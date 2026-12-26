import { expect, test } from '@playwright/test';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
	adminSessionPath,
	adminUserPath,
	authPath,
	configPath,
	ensureProject,
	overviewPath,
	settingsPath,
	uniqueEmail
} from './helpers';

const PROJECT = 'e2e-api-flow';
const PASSWORD = 'a-strong-password-42';

test.describe('auth lifecycle (backend)', () => {
	// Operator surfaces answer only for registered ids.
	test.beforeAll(async ({ request }) => {
		for (const project of [PROJECT, 'e2e-api-revoke', 'e2e-api-delete-user']) {
			await ensureProject(request, project);
		}
	});

	test('sign up → session → sign out', async ({ request }) => {
		const email = uniqueEmail('lifecycle');

		const signUp = await request.post(authPath(PROJECT, 'sign-up/email'), {
			data: { email, password: PASSWORD, name: 'Lifecycle User' }
		});
		expect(signUp.status()).toBe(200);
		const created = await signUp.json();
		expect(created.user.email).toBe(email);
		expect(created.token).toBeTruthy();

		// The session cookie set by sign-up authenticates follow-up requests.
		const session = await (await request.get(authPath(PROJECT, 'get-session'))).json();
		expect(session.user.email).toBe(email);
		expect(new Date(session.session.expiresAt).getTime()).toBeGreaterThan(Date.now());

		const signOut = await request.post(authPath(PROJECT, 'sign-out'), { data: {} });
		expect(signOut.ok()).toBe(true);

		const afterSignOut = await (await request.get(authPath(PROJECT, 'get-session'))).json();
		expect(afterSignOut).toBeNull();
	});

	test('sign in with wrong password is rejected', async ({ request }) => {
		const email = uniqueEmail('wrong-pass');
		await request.post(authPath(PROJECT, 'sign-up/email'), {
			data: { email, password: PASSWORD, name: 'Wrong Pass' }
		});

		const signIn = await request.post(authPath(PROJECT, 'sign-in/email'), {
			data: { email, password: 'not-the-password' }
		});
		expect(signIn.status()).toBe(401);
	});

	test('duplicate email sign-up is rejected', async ({ request }) => {
		const email = uniqueEmail('duplicate');
		const first = await request.post(authPath(PROJECT, 'sign-up/email'), {
			data: { email, password: PASSWORD, name: 'First' }
		});
		expect(first.ok()).toBe(true);

		const second = await request.post(authPath(PROJECT, 'sign-up/email'), {
			data: { email, password: PASSWORD, name: 'Second' }
		});
		expect(second.status()).toBeGreaterThanOrEqual(400);
		expect(second.status()).toBeLessThan(500);
	});

	test('requests from untrusted origins are rejected (CSRF)', async ({ request }) => {
		const signIn = await request.post(authPath(PROJECT, 'sign-in/email'), {
			data: { email: uniqueEmail('csrf'), password: PASSWORD },
			headers: { origin: 'https://evil.example.com' }
		});
		expect(signIn.status()).toBe(403);
	});

	test('project administrator can revoke a session', async ({ request }) => {
		const project = 'e2e-api-revoke';
		const email = uniqueEmail('revoke');
		await request.post(authPath(project, 'sign-up/email'), {
			data: { email, password: PASSWORD, name: 'Revoke Me' }
		});
		const overview = await (await request.get(overviewPath(project))).json();
		const session = overview.sessions.find((item: { email: string }) => item.email === email);
		expect(session).toBeTruthy();
		const revoked = await request.delete(adminSessionPath(project, session.id));
		expect(revoked.ok()).toBe(true);
		expect(await (await request.get(authPath(project, 'get-session'))).json()).toBeNull();
	});

	test('project administrator can delete a user and cascading sessions', async ({ request }) => {
		const project = 'e2e-api-delete-user';
		const email = uniqueEmail('delete');
		await request.post(authPath(project, 'sign-up/email'), {
			data: { email, password: PASSWORD, name: 'Delete Me' }
		});
		const before = await (await request.get(overviewPath(project))).json();
		const user = before.users.find((item: { email: string }) => item.email === email);
		expect(user).toBeTruthy();
		const deleted = await request.delete(adminUserPath(project, user.id));
		expect(deleted.ok()).toBe(true);
		const after = await (await request.get(overviewPath(project))).json();
		expect(after.users.map((item: { email: string }) => item.email)).not.toContain(email);
		expect(after.sessions.map((item: { email: string }) => item.email)).not.toContain(email);
	});

	test('management mutations return 404 for unknown records', async ({ request }) => {
		expect((await request.delete(adminUserPath(PROJECT, 'missing-user'))).status()).toBe(404);
		expect((await request.delete(adminSessionPath(PROJECT, 'missing-session'))).status()).toBe(404);
	});

	test('magic link: project sender, test email, and single-use sign-in', async ({ request }) => {
		const project = 'e2e-api-magic';
		await ensureProject(request, project);

		const received: { auth?: string; body: Record<string, unknown> }[] = [];
		const server = createServer((req: IncomingMessage, res) => {
			let raw = '';
			req.on('data', (chunk) => (raw += chunk));
			req.on('end', () => {
				try {
					received.push({
						auth: req.headers.authorization,
						body: JSON.parse(raw) as Record<string, unknown>
					});
				} catch {
					// ignore malformed probe
				}
				res.writeHead(200, { 'content-type': 'application/json' });
				res.end('{"ok":true}');
			});
		});
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		const port = (server.address() as AddressInfo).port;
		try {
			const senderUrl = `http://127.0.0.1:${port}/send`;
			const configure = await request.put(settingsPath(project), {
				data: {
					allowedOrigins: [],
					emailSender: {
						url: senderUrl,
						from: 'auth@example.com',
						apiKey: 'e2e-sender-key',
						extraBody: JSON.stringify({ mailboxId: 'mbx_e2e' })
					}
				}
			});
			expect(configure.ok(), await configure.text()).toBe(true);

			const config = await (await request.get(configPath(project))).json();
			expect(config.providers).toContain('magic-link');

			// Partial update: omitted extraBody preserves the stored provider fields.
			const rotate = await request.put(settingsPath(project), {
				data: {
					allowedOrigins: [],
					emailSender: { url: senderUrl, from: 'auth@example.com', apiKey: 'e2e-sender-key-2' }
				}
			});
			expect(rotate.ok(), await rotate.text()).toBe(true);

			const testSend = await request.post(`/api/projects/${project}/admin/email/test`, {
				data: { to: 'test@example.com' }
			});
			expect(testSend.ok(), await testSend.text()).toBe(true);
			expect(received.at(-1)?.auth).toBe('Bearer e2e-sender-key-2');
			expect(received.at(-1)?.body.mailboxId).toBe('mbx_e2e');

			const email = uniqueEmail('magic');
			const send = await request.post(authPath(project, 'sign-in/magic-link'), {
				data: { email, callbackURL: '/dashboard' }
			});
			expect(send.ok(), await send.text()).toBe(true);
			await expect.poll(() => received.filter((entry) => entry.body.to === email).length).toBe(1);
			const mail = received.filter((entry) => entry.body.to === email).at(-1)!;
			const link = String(mail.body.text).match(/https?:\/\/\S+/)?.[0];
			expect(link, 'magic link must be in the email text').toBeTruthy();

			const verify = await request.get(link!, { maxRedirects: 0 });
			expect(verify.status()).toBe(302);
			expect(verify.headers()['location']).toContain('/dashboard');
			const session = await (await request.get(authPath(project, 'get-session'))).json();
			expect(session.user.email).toBe(email);

			const replay = await request.get(link!, { maxRedirects: 0 });
			expect(replay.headers()['location']).toContain('error=INVALID_TOKEN');
		} finally {
			server.close();
		}
	});

	test('OAuth callback redirects escape the proxy un-followed', async ({ request }) => {
		// Better Auth answers /callback/<provider> with a 302 the BROWSER must
		// follow. The proxy once used fetch's default redirect: 'follow', which
		// replayed the Location against the auth service binding - the agent
		// worker saw a non-/agents path and 404'd, and a real sign-in's session
		// Set-Cookie rode the swallowed redirect. A bogus state must surface as
		// Better Auth's own error redirect, never a proxy-minted 404.
		const callback = await request.get(authPath(PROJECT, 'callback/google?state=bogus&code=x'), {
			maxRedirects: 0
		});
		expect(callback.status()).toBe(302);
		const location = callback.headers()['location'];
		expect(location).toContain(`/api/projects/${PROJECT}/auth/error`);
		expect(location).toContain('error=state_mismatch');
	});
});
