export interface WorkPageColors {
  readonly page: string;
  readonly edge: string;
  readonly ink: string;
  readonly quiet: string;
  readonly track: string;
  readonly raised: string;
  readonly done: string;
}

const light: WorkPageColors = {
  page: "#fffdf5",
  edge: "#fff9e8",
  ink: "#58351e",
  quiet: "#8a6242",
  track: "#f8ead0",
  raised: "#fffdf5",
  done: "#098571",
};
const dark: WorkPageColors = {
  page: "#251a13",
  edge: "#6d4f38",
  ink: "#fff2de",
  quiet: "#cbad8f",
  track: "#3f2e22",
  raised: "#64472f",
  done: "#70e4c8",
};

export const workPageColors = (isDark: boolean) => (isDark ? dark : light);
