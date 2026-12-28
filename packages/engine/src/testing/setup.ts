/** Runs in every test file; turn.ts says why. */

import { beforeEach } from "vitest";
import { turn } from "./turn.js";

beforeEach(turn);
