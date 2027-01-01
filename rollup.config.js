import decky from "@decky/rollup";
const config = decky({});
// Decky's default cleanup also deletes the installation ZIPs and archived builds in dist.
config.plugins = config.plugins.filter(plugin => plugin?.name !== "delete");
export default config;
