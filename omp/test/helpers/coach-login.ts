import { Database } from "bun:sqlite";
import { AuthStorage } from "@oh-my-pi/pi-coding-agent";
import { join } from "node:path";

/** Longer than a live check can take, with the five minutes before its end when omp renews a login. */
const NEEDED_MS = 60 * 60 * 1000;

/**
 * The logins of `provider` as omp keeps them in `agentDir`, in memory and without their refresh tokens. So nothing here
 * can renew, disable or rewrite the user's login: a renewal that is not saved would sign the user out.
 */
export async function borrowLogin(agentDir: string, provider: string): Promise<AuthStorage> {
	const db = new Database(join(agentDir, "agent.db"), { readonly: true });
	let rows: { data: string; salt: string | null }[];
	try {
		rows = db.query<{ data: string; salt: string | null }, [string]>(
			"SELECT data, salt FROM auth_credentials WHERE provider = ? AND credential_type = 'oauth' AND disabled_cause IS NULL ORDER BY id",
		).all(provider);
	} finally {
		db.close();
	}
	if (rows.length === 0) throw new Error(`omp has no ${provider} login`);
	if (rows.some(row => row.salt !== null)) throw new Error(`The ${provider} login is encrypted, and this check does not open it`);
	const logins = rows.map(({ data }) => ({ ...JSON.parse(data) as { access: string; expires: number }, type: "oauth" as const, refresh: "" }));
	if (logins.some(login => !(login.expires - Date.now() > NEEDED_MS))) throw new Error(`The ${provider} login ends too soon for a whole run`);
	const storage = await AuthStorage.create(":memory:", { refreshOAuthCredential: async () => { throw new Error("A live check never renews a login"); } });
	await storage.credentials.set(provider, logins);
	return storage;
}
