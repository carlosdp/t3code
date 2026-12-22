import { describe, expect, it } from "vite-plus/test";

import { chooseProject } from "./hire-project";

const titles = ["Harbor", "Atlas API", "Field Notes", "text-to-cad", "Launch Pad"];

describe("chooseProject", () => {
  // Anything but "starts" opens the composer, so a wrong guess never sets an agent to work.
  it.each([
    ["Add a rate limit in Atlas, sixty a minute.", "Atlas API", "starts"],
    ["The Field Notes export drops images.", "Field Notes", "starts"],
    ["Round the corners in text to CAD.", "text-to-cad", "starts"],
    ["Speed up the search index.", "Harbor", "starts"],
    ["Clear the form when I tap in the field.", "Harbor", "starts"],
    ["It crashes on launch.", "Launch Pad", "asks"],
    ["Make Atlas faster.", "Atlas API", "asks"],
    ["Fix it in Harbor, no, in Atlas.", "Atlas API", "asks"],
  ])("%s", (said, title, outcome) => {
    const choice = chooseProject(said, titles, 0);
    expect([titles[choice.index], choice.sure ? "starts" : "asks"]).toEqual([title, outcome]);
  });

  it.each([
    ["several projects share the word", "Fix it in Atlas.", ["Harbor", "Atlas API", "Atlas Web"]],
    ["New chat has no project of its own", "Fix the login.", ["Harbor", "Atlas API"]],
    ["the title has no capitals to go by", "アトラスのログインを直して", ["Harbor", "アトラス"]],
  ])("asks when %s", (_, said, candidates) => {
    expect(chooseProject(said, candidates, null).sure).toBe(false);
  });

  it("takes an exact title over a longer one that starts the same", () => {
    expect(chooseProject("Fix it in Atlas.", ["Atlas API", "Atlas"], 0)).toEqual({
      index: 1,
      sure: true,
    });
  });
});
