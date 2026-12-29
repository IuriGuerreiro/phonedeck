// Started by the assistant (Claude, Codex, ...), which talks MCP over stdin/stdout.
// Don't print to stdout here: it would break the protocol.
import { serveStdio } from "@modelcontextprotocol/server/stdio";

import { createServer } from "./server.ts";

serveStdio(createServer);
