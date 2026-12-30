/** Which copy of Tend the browser tests are talking to, and whose workspace
 *  they empty. Set these to run parts of the suite beside each other. */
export const ORIGIN = process.env.TEND_E2E_UI ?? "http://127.0.0.1:5174";
export const WORKSPACE = process.env.TEND_E2E_WORKSPACE ?? "e2e";
