#!/usr/bin/env node
import { run } from "./selection.mjs";

await run("accuracy", [["classic"], ["hubVagueCatalog"], ["hubNoList"], ["hub"]]);
