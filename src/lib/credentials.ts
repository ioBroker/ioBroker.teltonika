import { Credentials } from '@iobroker/adapter-core';

/**
 * Logins from the central credential storage of ioBroker (admin: Settings → Credentials).
 *
 * The configuration keeps only the ID of a credential (`system.credentials.<name>`), picked with the json-config
 * component `credential`; the secret itself lives encrypted in that object, so one login can serve several
 * devices and instances, and changing it is done in one place. Admin finds the instances that use a credential
 * by looking for its ID in their `native`, so nothing has to be registered for the "used by" column.
 */

export interface Login {
    user: string;
    password: string;
    /** Display name of the credential, for the log */
    name: string;
}

export default class CredentialStore {
    private readonly watched = new Set<string>();

    constructor(private readonly adapter: ioBroker.Adapter) {}

    /**
     * Read the login of a credential and restart the instance whenever it changes, so that a new password is
     * taken without touching the instance configuration.
     *
     * Watched before it is read, and also when reading fails: a credential that is missing now - deleted, or
     * not created yet - starts the instance again as soon as the user creates it under the same ID.
     *
     * @param id the ID of the credential, e.g. `system.credentials.teltonika`
     * @throws {Error} if the credential does not exist or carries no login
     */
    async login(id: string): Promise<Login> {
        await this.watch(id);
        const credential = await Credentials.getCredentials<Partial<Credentials.LoginPasswordCredentials>>(
            this.adapter,
            id,
        );
        const user = String(credential.values.login ?? '').trim();
        if (!user) {
            throw new Error('it has no login. Select a credential with login and password');
        }
        return { user, password: String(credential.values.password ?? ''), name: credential.name || id };
    }

    private async watch(id: string): Promise<void> {
        if (this.watched.has(id)) {
            return;
        }
        this.watched.add(id);
        try {
            await Credentials.subscribeCredentials(this.adapter, id, () => {
                this.adapter.log.info(`Credential "${id}" was changed. Restarting...`);
                this.adapter.restart();
            });
        } catch (error) {
            this.adapter.log.warn(
                `Cannot watch the credential "${id}": ${error instanceof Error ? error.message : String(error)}`,
            );
        }
    }
}
