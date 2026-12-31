import "dotenv/config";
import { importDocumentFiles } from "../src/documentStorage.js";

const rows = importDocumentFiles();
console.log(JSON.stringify(rows, null, 2));
process.exit(0);
