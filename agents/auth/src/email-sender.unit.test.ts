import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emailSenderSchema, settingsRequestSchema, testEmailRequestSchema } from './schemas.js';

const sender = (url: string, extra: Record<string, unknown> = {}) =>
	emailSenderSchema.safeParse({ url, from: 'auth@example.com', apiKey: 'secret', ...extra });

test('sender URL allows public HTTPS and localhost HTTP, rejects private hosts', () => {
	assert.equal(sender('https://api.example.com/emails').success, true);
	assert.equal(sender('http://localhost:8080/send').success, true);
	assert.equal(sender('http://127.0.0.1:8080/send').success, true);
	assert.equal(sender('http://api.example.com/emails').success, false);
	assert.equal(sender('https://10.0.0.1/send').success, false);
	assert.equal(sender('https://169.254.169.254/latest/meta-data').success, false);
	assert.equal(sender('https://172.16.0.1/send').success, false);
	assert.equal(sender('https://192.168.1.5/send').success, false);
	assert.equal(sender('https://user:pass@api.example.com/send').success, false);
});

test('extra body must be a JSON object', () => {
	assert.equal(
		sender('https://api.example.com/emails', { extraBody: '{"mailboxId":"mbx"}' }).success,
		true,
	);
	assert.equal(sender('https://api.example.com/emails', { extraBody: '' }).success, true);
	assert.equal(sender('https://api.example.com/emails', { extraBody: '[1,2]' }).success, false);
	assert.equal(sender('https://api.example.com/emails', { extraBody: '{broken' }).success, false);
});

test('settings accept sender updates, clearing, and omitted extra body', () => {
	const base = { allowedOrigins: [] };
	assert.equal(
		settingsRequestSchema.safeParse({ ...base, emailSender: { clear: true } }).success,
		true,
	);
	assert.equal(
		settingsRequestSchema.safeParse({
			...base,
			emailSender: { url: 'https://api.example.com/emails', from: 'auth@example.com' },
		}).success,
		true,
	);
	assert.equal(
		settingsRequestSchema.safeParse({
			...base,
			emailSender: { url: 'https://10.0.0.1/send', from: 'auth@example.com' },
		}).success,
		false,
	);
});

test('test email requires a valid recipient', () => {
	assert.equal(testEmailRequestSchema.safeParse({ to: 'you@example.com' }).success, true);
	assert.equal(testEmailRequestSchema.safeParse({ to: 'not-an-email' }).success, false);
});
