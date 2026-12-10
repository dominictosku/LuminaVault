import { expect, test } from '@playwright/test';
import { createHmac } from 'node:crypto';

// This suite owns a fresh disposable database; it never connects to the developer vault.
test('login, split expense, CSV import, planner and MFA recovery', async ({ page, request }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const credentials = { username: 'smoke-owner', password: 'smoke-password-123' };
  const registration = await request.post('/api/auth/register', { data: credentials });
  expect(registration.ok()).toBeTruthy();
  const { token } = await registration.json();
  const headers = { Authorization: `Bearer ${token}` };
  const accountResponse = await request.post('/api/finance/accounts', { headers, data: {
    name: 'Smoke checking', type: 'Checking', currency: 'CHF', startingBalance: 1000, balance: 1000, color: '#14b8a6', isArchived: false,
  } });
  expect(accountResponse.ok()).toBeTruthy();
  const account = await accountResponse.json();
  const house = await (await request.post('/api/houses', { headers, data: { name: 'Smoke home' } })).json();
  const roomResponse = await request.post(`/api/houses/${house.id}/rooms`, { headers, data: {
    name: 'Smoke room', color: '#14b8a6', x: 0, z: 0, width: 5, depth: 4, height: 2.5,
  } });
  expect(roomResponse.ok()).toBeTruthy();
  await page.goto('/login');
  await page.locator('[name=username]').fill(credentials.username);
  await page.locator('[name=password]').fill(credentials.password);
  await page.locator('button[type=submit]').click();
  await expect(page).toHaveURL(/dashboard$/);
  expect(await page.evaluate(() => localStorage.getItem('lv_token'))).toBeNull();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();

  await page.goto('/transactions');
  await page.locator('#tx-account').selectOption({ label: 'Smoke checking · Checking' });
  await page.locator('#tx-amount').fill('30');
  await page.locator('#tx-payee').fill('Split smoke expense');
  await page.getByRole('button', { name: '+ Add split', exact: true }).click();
  await page.getByLabel('Split amount').first().fill('10');
  await page.getByRole('button', { name: '+ Row', exact: true }).click();
  await expect(page.getByLabel('Split amount')).toHaveCount(2);
  await page.getByLabel('Split amount').last().fill('20');
  await expect(page.getByLabel('Split amount').first()).toHaveValue('10');
  await expect(page.getByLabel('Split amount').last()).toHaveValue('20');
  const saved = page.waitForResponse(r => r.url().endsWith('/api/finance/transactions') && r.request().method() === 'POST');
  await page.locator('button[type=submit]').click();
  expect((await saved).ok()).toBeTruthy();
  await expect(page.getByText('Split smoke expense', { exact: true })).toBeVisible();

  await page.goto('/data');
  await page.locator('input[accept=".csv,text/csv"]').setInputFiles({ name: 'smoke.csv', mimeType: 'text/csv', buffer: Buffer.from('Date,Payee,Amount\n2026-01-10,CSV smoke expense,-15\n') });
  await expect(page.getByText('Bank CSV mapping')).toBeVisible();
  const imported = page.waitForResponse(r => r.url().includes('/api/data/import/bank-csv') && !r.url().includes('preview'));
  await page.getByRole('button', { name: /Import CSV/ }).click();
  const importedResponse = await imported;
  expect(importedResponse.ok()).toBeTruthy();
  expect((await importedResponse.json()).transactions).toBe(1);

  await page.goto('/planner');
  await expect(page.getByRole('button', { name: /Smoke room/ })).toBeVisible();
  await expect(page.locator('canvas')).toBeVisible();
  await page.getByRole('button', { name: /Smoke room/ }).click();
  await expect(page.getByRole('button', { name: /Overview/ })).toBeVisible();

  const setup = await (await request.post('/api/auth/2fa/setup', { headers })).json();
  const bits = [...setup.secret].map((c: string) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b: string) => parseInt(b, 2)));
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac('sha1', key).update(counter).digest(); const offset = mac[mac.length - 1] & 15;
  const code = ((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
  const enabled = await request.post('/api/auth/2fa/enable', { headers, data: { code } });
  expect(enabled.ok()).toBeTruthy();
  const { recoveryCodes } = await enabled.json();
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator('[name=username]').fill(credentials.username);
  await page.locator('[name=password]').fill(credentials.password);
  await page.locator('button[type=submit]').click();
  await expect(page.locator('[name=totpCode]')).toBeVisible();
  await page.getByRole('button', { name: 'Use a recovery code' }).click();
  await page.locator('[name=recoveryCode]').fill(recoveryCodes[0]);
  const mfaRequest = page.waitForRequest(r => r.url().endsWith('/api/auth/login') && !!r.postDataJSON()?.challengeToken);
  await page.getByRole('button', { name: /Verify/ }).click();
  expect((await mfaRequest).postDataJSON().password).toBeNull();
  await expect(page).toHaveURL(/dashboard$/);
  const accounts = await page.request.get('/api/auth/status'); expect(accounts.ok()).toBeTruthy();
  expect(account.id).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
