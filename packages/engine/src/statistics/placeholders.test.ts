import { describe, expect, it } from "vitest";
import { filledUsage, fillPlaceholders } from "./placeholders.js";

const VALUES = { proficiency: 3, "tide pool:amount": 0, "salt:modifier": -1 };

describe("the {{…}} placeholders in content text", () => {
  it("take the number of the statistic they name", () => {
    expect(fillPlaceholders("{{proficiency}}/Long Rest, {{ salt:modifier }} and {{tide pool:amount}}", VALUES)).toBe("3/Long Rest, -1 and 0");
  });

  it("take a statistic's text where it has no number, whatever its capitals", () => {
    expect(fillPlaceholders("{{Ancestry:Type}} damage", VALUES, { "ancestry:type": "cold" })).toBe("cold damage");
  });

  it("keep a DC and its number apart", () => {
    expect(fillPlaceholders("a DC{{proficiency}} or DC {{proficiency}} save, 1d{{proficiency}}", VALUES)).toBe("a DC 3 or DC 3 save, 1d3");
  });

  it("stay as written when they name nothing, and leave a usage line unsaid", () => {
    expect(fillPlaceholders("{{tide:count}}/Long Rest", VALUES)).toBe("{{tide:count}}/Long Rest");
    expect(filledUsage("{{tide:count}}/Long Rest", VALUES)).toBeNull();
    expect(filledUsage("{{proficiency}}/Long Rest", VALUES)).toBe("3/Long Rest");
    expect(filledUsage("1/Short Rest", VALUES)).toBe("1/Short Rest");
  });
});
