import { expect, test } from '@playwright/test';
import { ensureProject, functionAdminPath, FUNCTIONS_PROJECT } from './helpers';

/**
 * The functions console page: sidebar entry from the manifest, deploying a
 * function from the UI form, and managing project env vars.
 */

test.describe('functions console', () => {
	test.beforeAll(async ({ request }) => {
		await ensureProject(request, FUNCTIONS_PROJECT);
		await request.delete(functionAdminPath(FUNCTIONS_PROJECT, 'ui-fn'));
	});

	test('the sidebar shows Functions from the manifest', async ({ page }) => {
		await page.goto(`/dashboard/${FUNCTIONS_PROJECT}/functions`);
		await expect(page.getByTestId('nav-functions')).toBeVisible();
		await expect(page.getByTestId('functions-page')).toBeVisible();
	});

	test('the project overview carries a Functions card', async ({ page }) => {
		await page.goto(`/dashboard/${FUNCTIONS_PROJECT}`);
		await expect(page.getByTestId('product-functions')).toBeVisible();
		await expect(page.getByTestId('overview-functions-count')).toBeVisible();
		await expect(page.getByTestId('overview-functions-env-count')).toBeVisible();
	});

	test('a demo project renders the notice instead of a 502', async ({ page }) => {
		await page.goto('/dashboard/demo-abcdef123456/functions');
		await expect(page.getByTestId('functions-page')).toBeVisible();
		await expect(page.getByTestId('functions-demo')).toBeVisible();
		await expect(page.getByTestId('new-function')).toHaveCount(0);
	});

	test('deploys a function from the UI and lists it', async ({ page }) => {
		await page.goto(`/dashboard/${FUNCTIONS_PROJECT}/functions`);
		await page.getByTestId('new-function').click();
		await page.getByTestId('function-name').fill('ui-fn');
		await page
			.getByTestId('function-code')
			.fill(`Deno.serve(async () => Response.json({ from: 'ui' }));`);
		await page.getByTestId('deploy-function').click();

		await expect(page.getByTestId('function-row-ui-fn')).toBeVisible();
		await expect(page.getByTestId('functions-notice')).toContainText('deployed ui-fn');
	});

	test('sets and removes a project env var from the UI', async ({ page }) => {
		await page.goto(`/dashboard/${FUNCTIONS_PROJECT}/functions`);
		await page.getByTestId('env-key').fill('UI_ENV_KEY');
		await page.getByTestId('env-value').fill('ui-secret');
		await page.getByTestId('env-set').click();

		await expect(page.getByTestId('env-row-UI_ENV_KEY')).toBeVisible();
		await page.getByTestId('env-remove-UI_ENV_KEY').click();
		await expect(page.getByTestId('env-row-UI_ENV_KEY')).toHaveCount(0);
	});
});
