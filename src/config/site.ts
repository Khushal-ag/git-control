const baseUrl =
  (
    typeof process.env.NEXT_PUBLIC_SITE_URL === "string" &&
    process.env.NEXT_PUBLIC_SITE_URL.length > 0
  ) ?
    process.env.NEXT_PUBLIC_SITE_URL.replace(/\/$/, "")
  : "https://git-control.khushalagarwal.dev";

export const siteConfig = {
  name: "GitControl",
  title: "GitControl: Learn Git Interactively in Your Browser",
  description:
    "Learn Git by doing. Type commands in a simulated terminal and watch the commit graph change. Six free lessons, from first commit to rebase. No sign-up.",
  url: baseUrl,

  authors: [
    { name: "Khushal Agarwal", url: "https://portfolio.khushalagarwal.dev" },
  ],

  creator: "Khushal Agarwal",
  publisher: "Khushal Agarwal",

  keywords: [
    "git",
    "git learning",
    "git simulation",
    "git visualizer",
    "gitcontrol",
    "git branches",
    "rebase",
    "merge conflict",
    "cherry-pick",
    "reflog",
  ],

  twitter: {
    handle: "@starkhush",
    site: "@starkhush",
  },

  robots: {
    index: true,
    follow: true,
  },
};
