/**
 * The site has two addresses: the first one shows the presentation, and the other one is the editor. No
 * other file knows their names. A copy at any other address has the editor at `/` and the presentation
 * at `/about`, with nothing to set.
 */
export const HOME = "https://alchemesh.dev";
export const EDITOR = "https://editor.alchemesh.dev";
/** The service for assistants in a browser, in `apps/mcp`. */
export const SERVICE = "https://mcp.alchemesh.dev";

/** Hosts that show the presentation. */
const HOSTS = [new URL(HOME).hostname, `www.${new URL(HOME).hostname}`];

/** A path that leads to the editor from every address. What follows `#` and `?` goes along. */
export const TO_EDITOR = "/editor";
/** Where the first address gives the projects that it has. */
export const HANDOVER = "/handover";

const exactly = (host: string) => ({ type: "host" as const, value: host.replaceAll(".", "\\.") });
const atHome = HOSTS.map(exactly);

/** None of them is permanent: a browser that remembers one would not see an earlier version of the site again. */
export const redirects = [
  ...atHome.flatMap((host) => [
    { source: "/", has: [host, { type: "query" as const, key: "demo" }], destination: `${EDITOR}/`, permanent: false },
    { source: "/about", has: [host], destination: "/", permanent: false },
    { source: TO_EDITOR, has: [host], destination: `${EDITOR}/`, permanent: false },
  ]),
  { source: TO_EDITOR, destination: "/", permanent: false },
  // The first icon. Browsers remember its address, and a page that was open since then still asks for it.
  { source: "/icon.svg", destination: "/icon.png", permanent: false },
];

export const rewrites = atHome.map((host) => ({ source: "/", has: [host], destination: "/about" }));

/** The presentation is what a search should find, and not the editor with a scene of somebody. */
export const unlisted = { source: "/:path*", has: [exactly(new URL(EDITOR).hostname)], headers: [{ key: "X-Robots-Tag", value: "noindex" }] };

/**
 * Links from before the editor had its own address have a scene or an invitation after `#`. A server never
 * hears of that part, so the page passes it on. This goes into the page as text, before its styles and
 * before anything is painted, so it uses nothing from outside.
 */
export const FIRST_LINKS = `(${passOn})(${JSON.stringify(HOSTS)},${JSON.stringify(EDITOR)})`;

function passOn(hosts: string[], editor: string): void {
  if (!hosts.includes(location.hostname)) return;
  const look = () => {
    if (!/^#(s|edit|view)=/.test(location.hash)) return;
    document.documentElement.style.display = "none";
    location.replace(`${editor}/${location.search}${location.hash}`);
  };
  look();
  addEventListener("hashchange", look);
}
