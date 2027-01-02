import type { Metadata } from "next";
import type { ReactNode } from "react";
import { MOST_SAID } from "../../src/agent/prompt.ts";
import { EDITOR, HOME, SERVICE } from "../../src/addresses.ts";
import { MOST_BYTES, MOST_VERSIONS } from "../../src/projects/versions.ts";
import { LIMITS } from "../../src/room/protocol.ts";
import { KEPT_DAYS } from "../../src/visits/visits.ts";

export const metadata: Metadata = { title: "Privacy - Alchemesh" };

/** tests/unit/privacy.test.ts and tests/e2e/privacy.spec.ts check what this says about the page and its server. */
export default function Privacy() {
  return (
    <main className="privacy">
      <article>
        <h1>Privacy</h1>
        <p>
          This is about {new URL(HOME).hostname}, {new URL(EDITOR).hostname} and {new URL(SERVICE).hostname}. A copy that someone else runs may work differently.
        </p>
        <p>
          There are no accounts, cookies or ads. Visits are counted without anything about you. Your browser builds the scene, and a server only gets it when you send a free message, invite someone, or use an assistant that builds the scene at {new URL(SERVICE).hostname}.
        </p>

        <h2>What you ask a model</h2>
        <p>Each message goes out with the conversation so far, your script and pictures of the scene. Who gets it depends on how you connect. When you change the account, or the company that made the model, the next message goes with the script and the name of the part you selected last. A box says whether the earlier messages and the pictures that you added go there too, and you can change it before anything is sent. It is ticked when you connect an account, and empty when you choose a model of another company or go back to the free messages.</p>
        <p>A picture that you add to a message goes to the same company as the message, and again with the next ones. Before that your browser draws it anew and smaller, so what the camera wrote into the file, such as the place, stays with you. The picture is in this tab until you close it, and is never kept with the project.</p>
        <ul>
          <li>
            <b>Free messages</b> go through the server of this site to the AI Gateway of Vercel. The gateway gives them to a company that runs Claude: Anthropic, Amazon or Google. That company has rules of its own. The server does not store or log what you wrote. Vercel says that its gateway{" "}
            <Out to="https://vercel.com/docs/ai-gateway/security-and-compliance/zdr">does not keep it either</Out>.
          </li>
          <li>
            <b>OpenRouter</b> gets your messages straight from your browser, and gives them to a company that runs the model you chose. It says that it does not store them unless you turn that on,{" "}
            <Out to="https://openrouter.ai/docs/guides/privacy/data-collection">with a few exceptions</Out>. Each of those companies has <Out to="https://openrouter.ai/docs/guides/privacy/provider-logging">its own rules</Out>.
          </li>
          <li>
            <b>With your own Anthropic key</b>, messages go straight from your browser to Anthropic. It says that it deletes them within 30 days,{" "}
            <Out to="https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data">with some exceptions</Out>, and that by default it{" "}
            <Out to="https://privacy.claude.com/en/articles/7996868-is-my-data-used-for-model-training">does not train its models on them</Out>.
          </li>
        </ul>
        <p>“Download the conversation” writes a file on your device, and sends it to nobody. It has your messages and the answers, the scripts, your pictures and those that the model saw, how each step went and the version of your browser. Your key and the links to shared scenes are left out.</p>
        <p>A message that you did not send yet stays in your tab, so that it is still there after you load the page again.</p>

        <h2>Your projects</h2>
        <p>
          A scene that you or a model changed is kept in this browser, with its name and a small picture, until you delete it under “Projects”. It is not sent to anyone for that. Your conversation is only kept if you turn on “Remember in this browser” for a project. It then has your last messages and the answers, up to {MOST_SAID.toLocaleString("en")} characters, the parts they were about and a random name for the account they went to. When you come back, they go out with your next message as described above. Turning it off, clearing the conversation or deleting the project takes them out. Links, shared scenes and copies never have them. A shared scene that you changed is kept with the code of its link, so whoever uses this browser can open it.
        </p>
        <p>
          This browser also keeps earlier versions of each project: the script, a small picture and the time of each one, and no message. A project has up to {MOST_VERSIONS} of them. Together with the files that only they use, they take up to {MOST_BYTES / 2 ** 20} MB, and the newest one stays even when it is larger. The oldest go first, and also when the browser runs out of space. To delete them, delete the project under “Projects”. They are gone when you close that list, because “Undo” works until then. If the page closes before that, the next visit deletes them. Links, shared scenes and copies never have them.
        </p>
        <p>
          The editor used to be at {new URL(HOME).hostname}. The first time that you open it at {new URL(EDITOR).hostname}, it copies the projects that this browser has there, with their files, pictures and conversations, and keeps a note that this is done. They go from one page to the other inside your browser, and to no server. The first ones stay where they are. Your key does not go along.
        </p>
        <p>A scene that you only looked at leaves nothing behind, unless the server cannot save it: then this browser keeps a copy under “Projects”. When you open the script, or all the numbers of a part, this browser keeps that they are open, and nothing else about them.</p>

        <p>A file that you drop on the page is read there and sent to nobody, unless an agent that you connected asks for the model. Your script then has its name. A model that you ask gets that name, pictures of the scene with its shape, and its measures. The file is kept in this browser with your project. It goes when you delete the project, or some time after neither the script nor an earlier version names the file any more.</p>

        <h2>Your key</h2>
        <p>
          A key lives in the memory of the page, and is gone when you close or reload it. If you tick “Keep in this browser”, an Anthropic key stays in this browser until you disconnect. Keys never go to the server of this site.
        </p>

        <h2>Shared scenes</h2>
        <p>
          Whoever has the link can see the scene, and the link to edit also lets them change it. People in the scene see your name there, your pointer and cursor, the part you selected and where you look from. They do not see your conversation with the model.
        </p>
        <p>
          The server keeps the script and its changes, which can include text that you deleted, until {LIMITS.daysUnused} days after someone last used the scene. When space gets scarce, a scene that nobody changed can go after {LIMITS.daysUnchanged} day. Whoever can edit the scene can delete it sooner: “Delete” is under “Invite”, and it takes the scene from the server at once. Everyone who has it open keeps a copy. Names and pointers are passed on and not stored. A name that you choose stays in your browser for next time.
        </p>
        <p>“Copy link” is something else: the whole scene is inside the link, and the server keeps nothing.</p>

        <h2>Your own agent</h2>
        <p>
          When you connect an agent on your computer to a scene, their messages go through the server of this site encrypted between your browser and the agent. The server passes them on encrypted and keeps none. As with everything on this page, you trust the code that this site sends. The agent gets no other project, no key and no conversation. It can read the script, the parts, which one you selected, what is wrong in the scene and pictures of it. It can also save the model as a file, with the shapes and pictures from your own files in it. What the agent reads goes on to the service that runs that agent.
        </p>

        <h2>An assistant in another app</h2>
        <p>
          An assistant that you connect to {new URL(SERVICE).hostname} sends the script of each scene to that server. The server builds the scene in its memory and answers with the sizes, what looks wrong and a link that has the whole script in it. It keeps none of them. Its log has the time of each request, how long it took, the size of the script and how it ended, and never the script or the link. The company of the assistant sees the script and the answer in your conversation, and has rules of its own.
        </p>

        <h2>What is counted</h2>
        <p>
          For each day this site keeps five numbers: how many visits there were, and in how many of them someone moved a part by hand, sent a message, downloaded a file, or shared a scene. It deletes them after {KEPT_DAYS} days.
        </p>
        <p>
          Your browser sends the name of what happened, such as “moved”, once for each visit. The page adds nothing to it. As with every request, the server sees your address and browser, and these numbers do not keep them. The server adds one to a number of that day. It does not store the time of day, a code for you, or anything that you wrote, and it has no numbers for each visitor. If your browser asks sites not to track you, with “Do Not Track” or Global Privacy Control, nothing is counted.
        </p>
        <p>
          Free messages, shared scenes and connections of agents have limits, so the server counts them, what the messages cost, how much the agents use and how long shared scenes are open, for each internet address. It stores a code in place of the address. The code changes every day and is deleted after two days. For the number of new shared scenes it changes every hour and is deleted after one. So that one address cannot use up what everybody shares, the server also counts connections, visits and use for each address, in its memory only and for at most a day.
        </p>
        <p>The stored numbers and the shared scenes are in a database at Upstash.</p>

        <h2>The site</h2>
        <p>
          Vercel hosts it and <Out to="https://vercel.com/docs/logs/runtime">logs requests to the server</Out>, with things like the time, the path and your browser. That includes the requests that count a visit, but the path does not say what happened. The code of a shared scene is never part of a path.
        </p>
        <p>
          You can read <Out to="https://github.com/tupizz/alchemesh/tree/main/apps/playground">the code of all this</Out>. Questions go to the <Out to="https://github.com/tupizz/alchemesh/issues">issues on GitHub</Out>, which are public.
        </p>
      </article>
    </main>
  );
}

const Out = ({ to, children }: { to: string; children: ReactNode }) => (
  <a href={to} target="_blank" rel="noreferrer">
    {children}
  </a>
);
