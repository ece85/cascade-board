import { expect, test } from '@playwright/test'

async function overflow(page) {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
}

test('a phone switches map and plots without horizontal overflow', async ({ page }) => {
  await page.goto('/?view=map&stat=fcst24&b=topo')
  await page.getByRole('navigation', { name: 'Mobile views' }).waitFor()
  expect(await overflow(page)).toBeLessThanOrEqual(1)
  expect(await page.locator('.app').getAttribute('data-compact')).toBe('true')

  await page.getByRole('button', { name: 'Controls' }).click()
  const sheet = page.getByRole('dialog', { name: 'Controls' })
  await expect(sheet).toBeVisible()
  await expect(sheet.getByRole('combobox', { name: 'Color pins by' })).toBeVisible()
  await expect(sheet.getByRole('combobox', { name: 'Basemap' })).toBeVisible()
  await expect(sheet.getByRole('group', { name: 'Time range' })).toBeVisible()
  expect(await overflow(page)).toBeLessThanOrEqual(1)
  await page.getByRole('button', { name: 'Done' }).click()

  await page.getByRole('navigation', { name: 'Mobile views' }).getByRole('button', { name: /Plots/ }).click()
  await expect(page.getByTestId('plots-view')).toBeVisible()
  await expect(page.locator('.view.is-hidden [data-testid="map-view"]')).toHaveCount(1)
  expect(await overflow(page)).toBeLessThanOrEqual(1)
})
