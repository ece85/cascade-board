// CCSDS 121.0-B-3 adaptive entropy decoder for GRIB2 template 5.42.
// ECMWF Open Data uses this packing (libaec flags: MSB, preprocess, block 32,
// reference-sample interval 128). No native addon: Render's Node image has
// no libaec/eccodes package.

const AEC_DATA_SIGNED = 1
const AEC_DATA_PREPROCESS = 8
const AEC_PAD_RSI = 32
const SE_TABLE_SIZE = 90
const ROS = 5

const SE_TABLE = new Int32Array(2 * (SE_TABLE_SIZE + 1))
{
  let k = 0
  for (let i = 0; i < 13; i += 1) {
    const ms = k
    for (let j = 0; j <= i; j += 1) {
      SE_TABLE[2 * k] = i
      SE_TABLE[2 * k + 1] = ms
      k += 1
    }
  }
}

function idLength(bits, flags) {
  if (bits > 16) return 5
  if (bits > 8) return 4
  if (flags & 16) {
    if (bits <= 2) return 1
    if (bits <= 4) return 2
    throw new Error(`Restricted CCSDS bits ${bits} are not supported`)
  }
  return 3
}

// Inverse of the CCSDS preprocessor. Each reference-sample interval starts
// with a raw sample; the rest are mapped differences.
function unprocess(samples, count, bits, output, emitted) {
  const xmax = 2 ** bits - 1
  const med = Math.floor(xmax / 2) + 1
  let data = samples[0] >>> 0
  output[emitted] = data
  let written = 1
  for (let index = 1; index < count; index += 1) {
    const d = samples[index] >>> 0
    const half = (d >>> 1) + (d & 1)
    const mask = data & med ? xmax : 0
    const limit = (mask ^ data) >>> 0
    if (half <= limit) data = (data + ((d >>> 1) ^ (~((d & 1) - 1)))) >>> 0
    else data = (mask ^ d) >>> 0
    output[emitted + written] = data
    written += 1
  }
  return written
}

export function decodeAec(input, { bits, flags = 0, blockSize, rsi, points }) {
  if (!bits || bits > 32) throw new Error(`Bad CCSDS bit width ${bits}`)
  if (!blockSize || !rsi) throw new Error('Bad CCSDS block size')
  if (flags & AEC_DATA_SIGNED) throw new Error('Signed CCSDS samples are not used by ECMWF Open Data')
  const data = input instanceof Uint8Array ? input : Uint8Array.from(input)
  const pp = (flags & AEC_DATA_PREPROCESS) !== 0
  const pad = (flags & AEC_PAD_RSI) !== 0
  const idLen = idLength(bits, flags)
  const modi = 1 << idLen
  const rsiSize = rsi * blockSize
  const rsiBuf = new Uint32Array(rsiSize)
  const output = new Uint32Array(points)
  let bytePos = 0
  let bitOff = 0
  let cur = 0
  let rsip = 0
  let emitted = 0
  let ref = pp ? 1 : 0
  let encoded = pp ? blockSize - 1 : blockSize

  function getBits(n) {
    let value = 0
    let left = n
    while (left > 0) {
      if (bitOff === 0) {
        if (bytePos >= data.length) return null
        cur = data[bytePos]
        bytePos += 1
        bitOff = 8
      }
      const take = left < bitOff ? left : bitOff
      bitOff -= take
      value = value * 2 ** take + ((cur >> bitOff) & ((1 << take) - 1))
      left -= take
    }
    return value >>> 0
  }

  function getFs() {
    let count = 0
    if (bitOff > 0) {
      const bitsHere = cur & ((1 << bitOff) - 1)
      if (bitsHere === 0) {
        count += bitOff
        bitOff = 0
      } else {
        const lead = Math.clz32(bitsHere) - (32 - bitOff)
        bitOff -= lead + 1
        return count + lead
      }
    }
    while (bytePos < data.length) {
      const byte = data[bytePos]
      bytePos += 1
      if (byte === 0) {
        count += 8
        continue
      }
      const lead = Math.clz32(byte) - 24
      cur = byte
      bitOff = 8 - lead - 1
      return count + lead
    }
    return null
  }

  function put(sample) {
    if (rsip >= rsiSize) throw new Error('CCSDS reference interval overflow')
    rsiBuf[rsip] = sample >>> 0
    rsip += 1
  }

  function flush(count = rsip) {
    const use = Math.min(rsip, count)
    if (!use) return
    if (emitted + use > points) throw new Error(`CCSDS decoded ${emitted + use} samples for ${points} points`)
    if (pp) emitted += unprocess(rsiBuf, use, bits, output, emitted)
    else {
      output.set(rsiBuf.subarray(0, use), emitted)
      emitted += use
    }
    rsip = 0
  }

  function finishInterval() {
    if (rsip === rsiSize) {
      flush()
      ref = pp ? 1 : 0
      encoded = pp ? blockSize - 1 : blockSize
      if (pad) bitOff = 0
    } else {
      ref = 0
      encoded = blockSize
    }
  }

  function split(id) {
    const k = id - 1
    const factor = 2 ** k
    if (ref) {
      const sample = getBits(bits)
      if (sample == null) return false
      put(sample)
    }
    const count = encoded
    const start = rsip
    for (let index = 0; index < count; index += 1) {
      const fs = getFs()
      if (fs == null) return false
      put((fs * factor) >>> 0)
    }
    if (k) {
      for (let index = 0; index < count; index += 1) {
        const low = getBits(k)
        if (low == null) return false
        rsiBuf[start + index] = (rsiBuf[start + index] + low) >>> 0
      }
    }
    return true
  }

  function zeroBlock() {
    const fs = getFs()
    if (fs == null) return false
    let blocks = fs + 1
    if (blocks === ROS) {
      const used = Math.floor(rsip / blockSize)
      blocks = Math.min(rsi - used, 64 - (used % 64))
    } else if (blocks > ROS) blocks -= 1
    const samples = blocks * blockSize - ref
    if (samples < 0 || rsip + samples > rsiSize) throw new Error('CCSDS zero block does not fit the reference interval')
    for (let index = 0; index < samples; index += 1) put(0)
    return true
  }

  function secondExtension() {
    let index = ref
    while (index < blockSize) {
      const m = getFs()
      if (m == null) return false
      if (m > SE_TABLE_SIZE) throw new Error('CCSDS second-extension code is out of range')
      const d1 = m - SE_TABLE[2 * m + 1]
      if ((index & 1) === 0) {
        put((SE_TABLE[2 * m] - d1) >>> 0)
        index += 1
      }
      put(d1 >>> 0)
      index += 1
    }
    return true
  }

  while (emitted + rsip < points) {
    const id = getBits(idLen)
    if (id == null) break
    let ok = false
    if (id === 0) {
      const sub = getBits(1)
      if (sub == null) break
      if (ref) {
        const sample = getBits(bits)
        if (sample == null) break
        put(sample)
      }
      ok = sub === 1 ? secondExtension() : zeroBlock()
    } else if (id === modi - 1) {
      ok = true
      for (let index = 0; index < blockSize; index += 1) {
        const sample = getBits(bits)
        if (sample == null) {
          ok = false
          break
        }
        put(sample)
      }
    } else ok = split(id)
    if (!ok) break
    finishInterval()
  }
  flush(points - emitted)
  if (emitted !== points) throw new Error(`CCSDS decoded ${emitted} samples for ${points} points`)
  return output
}
