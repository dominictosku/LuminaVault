import { expect, test, Page } from '@playwright/test';

async function desktopMock(page: Page, mode: 'choose' | 'failed' | 'ready') {
  await page.addInitScript(({ mode }) => {
    let callback = 0;
    const state = {
      mode: mode === 'choose' ? 'choose' : 'local', status: mode === 'ready' ? 'ready' : mode === 'failed' ? 'failed' : 'stopped',
      baseUrl: location.origin, credentialId: 'local-vault:ui-test', transportSecret: 'test-transport',
      dataDirectory: '/test/vault', snapshots: mode === 'failed' ? [{ name: 'upgrade-0123456789abcdef0123456789abcdef.lvbackup', createdAt: 1700000000 }] : [],
      autoCheck: false, updateConfigured: true, selfUpdateSupported: true,
      error: mode === 'failed' ? 'The previous upgrade did not finish.' : null,
    };
    const calls: string[] = [];
    Object.assign(window, {
      desktopTestCalls: calls,
      __TAURI_INTERNALS__: {
        transformCallback: () => ++callback,
        invoke: async (command: string) => {
          calls.push(command);
          if (['desktop_initialize', 'desktop_status'].includes(command)) return state;
          if (command === 'desktop_check_update') return { available: true, version: '0.2.0', notes: 'Recovery and update improvements' };
          if (command === 'desktop_install_update') throw 'The update signature was invalid. The installed app is unchanged.';
          if (command === 'desktop_recover') return { ...state, status: 'failed', error: 'Recovery needs a compatible release.' };
          if (command === 'read_credential') return null;
          return null;
        },
      },
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
    });
  }, { mode });
  // These tests use mocked native commands and API responses, never the real E2E vault.
  await page.route('**/api/auth/refresh', route => route.fulfill({ status: 401, json: {} }));
  await page.route('**/api/auth/status', route => route.fulfill({ json: { hasUser: false, requiresSetupSecret: true } }));
}

test('desktop first launch offers local and remote vaults before authentication', async ({ page }) => {
  await desktopMock(page, 'choose');
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Vault connection', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open local vault', exact: true })).toBeVisible();
  await expect(page.getByLabel('Remote server address')).toBeVisible();
  await expect(page.locator('input[name=username]')).toHaveCount(0);
});

test('desktop recovery requires explicit confirmation and reports failures', async ({ page }) => {
  await desktopMock(page, 'failed');
  await page.goto('/login');
  await expect(page.getByRole('alert')).toContainText('previous upgrade');
  await page.getByText('Recovery snapshots', { exact: true }).click();
  page.once('dialog', dialog => dialog.dismiss());
  await page.getByRole('button', { name: 'Restore this snapshot' }).click();
  expect(await page.evaluate(() => (window as unknown as { desktopTestCalls: string[] }).desktopTestCalls)).not.toContain('desktop_recover');
  page.once('dialog', dialog => dialog.accept('RESTORE'));
  await page.getByRole('button', { name: 'Restore this snapshot' }).click();
  await expect(page.getByRole('alert')).toContainText('compatible release');
});

test('local registration hides the native setup secret and a rejected update remains recoverable', async ({ page }) => {
  await desktopMock(page, 'ready');
  await page.goto('/login');
  await expect(page.locator('input[name=username]')).toBeVisible();
  await expect(page.locator('input[name=setupSecret]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Change', exact: true }).click();
  await page.getByRole('button', { name: 'Check for updates', exact: true }).click();
  await expect(page.getByText('Version 0.2.0 is available.')).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Install and restart', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('signature was invalid');
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Check for updates', exact: true })).toBeEnabled();
});
