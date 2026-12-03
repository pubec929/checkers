// Terminal runner: jsc -m js/run-tests.js (macOS JavaScriptCore)
import { run } from './rules.test.js';
const { failed } = run((msg) => print(msg));
if (failed) throw new Error(`${failed} test(s) failed`);
