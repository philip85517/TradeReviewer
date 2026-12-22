import { afterEach, describe, expect, it } from "vitest";
import { isDefaultDirectoryLocation } from "./bootstrap-scope";

afterEach(() => window.history.replaceState(null, "", "/"));

describe("default directory location", () => {
  it("accepts the fills tab and its own paging controls", () => {
    window.history.replaceState(null, "", "/trades?tab=fills&fillOrder=desc&fillFrom=2015-05-13&fillTo=2015-05-13&fillPage=2");
    expect(isDefaultDirectoryLocation()).toBe(true);
    window.history.replaceState(null, "", "/trades?fillOrder=desc&fillPage=2");
    expect(isDefaultDirectoryLocation()).toBe(true);
  });

  it("rejects unrelated filters and invalid fill ranges", () => {
    window.history.replaceState(null, "", "/trades?tab=fills&q=600660");
    expect(isDefaultDirectoryLocation()).toBe(false);
    window.history.replaceState(null, "", "/trades?tab=fills&fillFrom=2015-02-30&fillTo=2015-05-13");
    expect(isDefaultDirectoryLocation()).toBe(false);
  });
});
