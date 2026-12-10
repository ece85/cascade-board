// Minimal GRIB2 reader for NCEP GFS 0.25° filtered messages.
// Supports grid template 3.0 (lat/lon, including the earth-shape prefix) and
// data representation template 5.0 (simple packing). Complex packing is rejected.

const EARTH_SHAPE_BYTES = 16

export function splitMessages(buffer) {
  const messages = []
  let offset = 0
  while (offset + 16 <= buffer.length) {
    if (buffer.toString('ascii', offset, offset + 4) !== 'GRIB') {
      offset += 1
      continue
    }
    if (buffer[offset + 7] !== 2) throw new Error('Only GRIB edition 2 is supported')
    const length = Number(buffer.readBigUInt64BE(offset + 8))
    if (!Number.isFinite(length) || length < 16 || offset + length > buffer.length) {
      throw new Error(`GRIB message length ${length} is outside the buffer`)
    }
    messages.push(buffer.subarray(offset, offset + length))
    offset += length
  }
  return messages
}

function sectionMap(message) {
  const sections = {}
  let offset = 16
  while (offset + 4 <= message.length) {
    if (message.toString('ascii', offset, offset + 4) === '7777') break
    const length = message.readUInt32BE(offset)
    if (length < 5 || offset + length > message.length) break
    const number = message[offset + 4]
    sections[number] = message.subarray(offset, offset + length)
    offset += length
  }
  return sections
}

export function parseGrid(section3) {
  if (!section3 || section3[4] !== 3) throw new Error('Missing GRIB section 3')
  const template = section3.readUInt16BE(12)
  if (template !== 0) throw new Error(`Unsupported grid template ${template}`)
  // Current GFS messages put shape-of-earth (16 bytes) before Ni. Older short
  // templates start Ni immediately. The long form is present when the section
  // is long enough and the first template byte is a known earth-shape code.
  const longForm = section3.length >= 14 + EARTH_SHAPE_BYTES + 42 && section3[14] <= 10
  const base = longForm ? 14 + EARTH_SHAPE_BYTES : 14
  const ni = section3.readUInt32BE(base)
  const nj = section3.readUInt32BE(base + 4)
  const la1 = section3.readInt32BE(base + 16) / 1e6
  const lo1 = section3.readInt32BE(base + 20) / 1e6
  const la2 = section3.readInt32BE(base + 25) / 1e6
  const lo2 = section3.readInt32BE(base + 29) / 1e6
  const di = section3.readInt32BE(base + 33) / 1e6
  const dj = section3.readInt32BE(base + 37) / 1e6
  const scan = section3[base + 41]
  if (!(ni > 0 && nj > 0 && ni * nj < 5_000_000)) throw new Error(`Bad grid size ${ni}x${nj}`)
  if (!(di > 0 && dj > 0)) throw new Error(`Bad grid spacing ${di}, ${dj}`)
  return { ni, nj, la1, lo1, la2, lo2, di, dj, scan, points: ni * nj }
}

// NCEP writes scale factors in sign-magnitude form. Two's complement turns
// the common precipitation scale -4 (0x8004) into -32764, and 2^-32764 underflows.
function signMagnitude(value) {
  return value & 0x8000 ? -(value & 0x7fff) : value
}

function readSignedBits(buffer, bitOffset, count) {
  let value = 0
  for (let bit = 0; bit < count; bit += 1) {
    const position = bitOffset + bit
    const byte = buffer[position >> 3]
    value = (value << 1) | ((byte >> (7 - (position & 7))) & 1)
  }
  return value
}

export function unpackSimple(section5, section7, points) {
  if (!section5 || section5[4] !== 5) throw new Error('Missing GRIB section 5')
  if (!section7 || section7[4] !== 7) throw new Error('Missing GRIB section 7')
  const template = section5.readUInt16BE(9)
  if (template !== 0) throw new Error(`Unsupported packing template ${template}`)
  const reference = section5.readFloatBE(11)
  const binaryScale = signMagnitude(section5.readUInt16BE(15))
  const decimalScale = signMagnitude(section5.readUInt16BE(17))
  const bits = section5[19]
  const data = section7.subarray(5)
  // Y = (R + X * 2^E) / 10^D. The decimal scale applies to the reference too.
  const divisor = 10 ** decimalScale
  const binary = 2 ** binaryScale
  const values = new Array(points)
  if (bits === 0) {
    values.fill(reference / divisor)
    return values
  }
  for (let index = 0; index < points; index += 1) {
    const packed = readSignedBits(data, index * bits, bits)
    values[index] = (reference + packed * binary) / divisor
  }
  return values
}

// Product-definition offsets that match NCEP template 4.0 and the leading
// fields of template 4.8 (accumulation). Forecast hour is taken from the file
// name by the caller; the statistical range length is read when present.
export function parseProduct(section4) {
  if (!section4 || section4[4] !== 4) throw new Error('Missing GRIB section 4')
  const template = section4.readUInt16BE(7)
  const product = {
    template,
    category: section4[9],
    parameter: section4[10],
    forecastHour: section4.readUInt32BE(18),
    levelType: section4[22],
    level: section4.readUInt32BE(24),
    rangeHours: null,
  }
  // Template 4.8 appends a statistical time range. The length we care about is
  // the 4-byte "length of the time range" after the process/type/unit triplet
  // that sits just before the end of the single-range form NCEP writes.
  if (template === 8 && section4.length >= 58) {
    product.rangeHours = section4.readUInt32BE(section4.length - 9)
  }
  return product
}

export function gridIndex(grid, lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return -1
  const lon360 = lon < 0 ? lon + 360 : lon
  const origin = grid.lo1 < 0 ? grid.lo1 + 360 : grid.lo1
  const i = Math.round((lon360 - origin) / grid.di)
  const southToNorth = (grid.scan & 0x40) !== 0
  const j = southToNorth
    ? Math.round((lat - grid.la1) / grid.dj)
    : Math.round((grid.la1 - lat) / grid.dj)
  if (i < 0 || j < 0 || i >= grid.ni || j >= grid.nj) return -1
  return j * grid.ni + i
}

export function decodeMessage(message) {
  const sections = sectionMap(message)
  const grid = parseGrid(sections[3])
  const product = parseProduct(sections[4])
  const values = unpackSimple(sections[5], sections[7], grid.points)
  return { grid, product, values }
}

export function decodeGrib(buffer) {
  return splitMessages(buffer).map((message) => decodeMessage(message))
}
