import "dotenv/config";
import { verifyDocumentChecksums } from "../src/documentStorage.js";

const rows = verifyDocumentChecksums();
console.log(JSON.stringify(rows, null, 2));
const bad = rows.filter((r) => !r.ok);
process.exit(bad.length === 0 ? 0 : 1);
