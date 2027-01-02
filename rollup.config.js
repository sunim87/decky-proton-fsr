import decky from "@decky/rollup";
const config = decky({});
// Decky's default cleanup also deletes the installation ZIPs and archived builds in dist.
const kept = config.plugins.filter(plugin => plugin?.name !== "delete");
if (kept.length !== config.plugins.length - 1) throw Error("@decky/rollup changed. Check what it deletes from dist.");
config.plugins = kept;
export default config;
