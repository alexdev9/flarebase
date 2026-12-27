import concurrently from 'concurrently';
import fs from 'fs';
import path from 'path';
import process from 'process';

const postInstall = process.env.POSTINSTALL === 'true';

const mode = postInstall ? 'postinstall' : 'local-dev';

const configPath = path.resolve('scripts', `${mode}.json`);

const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));

concurrently(config.commands, {
	prefix: config.prefix,
	killOthersOn: config.killOthers
});
