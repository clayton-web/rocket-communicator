import { expect, test, signInAsOwner } from '../../support/fixtures';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'core flag contract: desktop only');
});

test('the Core turn route refuses server-side when the flag is off', async ({ page }) => {
  await signInAsOwner(page);
  const response = await page.request.post('/api/v1/core/turns', {
    data: {
      idempotencyKey: 'e2e-flag-off',
      kind: 'report',
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-02T00:00:00.000Z',
    },
  });
  expect(response.status()).toBe(403);
  const body = await response.json();
  expect(body.error.code).toBe('FORBIDDEN');
});
