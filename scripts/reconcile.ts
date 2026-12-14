import { cardKey, withCardLock } from "../lib/delivery";
import { reconcile } from "../lib/discord";
import { listPending } from "../lib/gateway";

async function main() {
	const refs = await listPending();
	let failed = 0;
	for (const ref of refs) {
		try {
			if (!(await withCardLock(cardKey(ref), () => reconcile(ref)))) failed++;
		} catch {
			failed++;
		}
	}
	console.info(
		`Pending resources: ${refs.length}. Reconciled: ${refs.length - failed}. Retry: ${failed}.`,
	);
	if (failed) process.exitCode = 1;
}

main().catch(() => {
	console.error("Could not list pending approvals.");
	process.exitCode = 1;
});
