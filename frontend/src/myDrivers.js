import { derived } from "svelte/store";
import { driverMap, userEmail } from "#src/stores.js";
import EntityFactory from "../../backend/modules/lambdaDerby/src/shared/EntityFactory.js";

/**
 * Drivers at the selected event that are delegated to the logged-in user.
 *
 * No backend call: maintainerHashes already syncs onto every Participant
 * record through the app's existing realtime/HTTP pipeline (see $driverMap in
 * HotLoad.svelte), and getHashFromEmail() already runs in the browser
 * (crypto-browserify is wired into the webpack build), so "which drivers can I
 * edit" is a local filter, not an API call.
 */
export const myDrivers = derived(
    [driverMap, userEmail],
    ([$driverMap, $userEmail]) => {
        const myHash = new EntityFactory({}).getHashFromEmail($userEmail);
        if (!myHash) return [];
        return Object.values($driverMap).filter((ptcp) =>
            (ptcp.maintainerHashes || []).includes(myHash)
        );
    }
);
