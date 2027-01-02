# What can go wrong

Written before the code. Each line names the test that covers it.

| Failure | What the person must see | Test |
| --- | --- | --- |
| A reload, a crash or a closed tab takes the work of an hour | Every change is kept in the browser, also one right before the end, and also when the script has an error | `e2e/projects` |
| The page goes away while the disk is still busy with an earlier letter, and the last ones are lost | They are kept beside it at once, and the next page writes them | `e2e/projects`, `e2e/rooms` |
| Two tabs have the same project, and the last one to write wins | The second tab opens another scene. The list says which projects are open elsewhere | `e2e/projects` |
| A list that was open for a while renames, deletes or brings back a project as it was, and the work of another tab is gone | Only the name changes. "Undo" brings back what the disk had. What another tab works on is not deleted | `e2e/projects` |
| The browser gives a project to another tab while it keeps the first page for the back button, and that page writes over it | The page shows what was done since. When it did not hear of it, its own work goes on in a copy, and it says so | `e2e/projects` |
| Such a page only gives a new name, learns the new version from that, and its next word writes over the other tab | A new name says nothing about the script. Both scenes stay | `e2e/projects` |
| Two tabs could not save the same project, or one saves after the other left, and one of the two is gone | Each page leaves its own work, and the next one has both. A delete still deletes | `e2e/projects` |
| A project of an earlier page has no version, or something that it left cannot be read, and the rest is not found | It counts as the first version. What cannot be read holds up nothing else | `e2e/projects` |
| The browser closes the database, or refuses a scene that does not fit, and the scene is gone with the page | It waits beside the database, and the next page or project puts it there | `e2e/projects` |
| The link of someone else takes the place of what the person was making | It is a scene of its own, and is kept only when they change it | `e2e/projects` |
| A shared scene is deleted or expires while its maker is away | Their copy opens | `e2e/rooms` |
| A shared scene does not open, the person makes something else, and a reload puts the shared scene in its place | It is a project of its own, and the link is still in the address | `e2e/rooms` |
| The disk is slow, the person closes the list before it is there, and it opens after that | It opens at once and fills up later, so `Escape` closes it at any time | `e2e/projects` |
| A mistake is saved, and after a reload "Undo" has nothing to take back | The list has the scene from before a paste over everything, from before and after each answer, and from every two minutes of work by hand | `e2e/versions` |
| Someone goes back, and the newer scenes are gone, or the one of a moment ago | The one of now becomes a version first, no version leaves, and "Undo" works too | `e2e/versions` |
| Someone goes back to a much larger scene and sees a corner of it, or loses the view that they had for a small change | The view moves only when less than half of what it showed is left | `e2e/versions` |
| The disk is full of old versions, and the scene of now does not fit | The older half of all versions leaves until it fits. When the disk takes no version at all, going back still works, and so does "Undo" | `e2e/versions`, `unit/versions` |
| The browser refuses the versions, or never opens them | The projects open and are saved as before, and there are no versions to choose | `e2e/versions` |
| A version names a file that the script of now does not name, and the file was deleted | A file stays while the script or a version names it, and counts once for all of them | `e2e/versions`, `unit/versions` |
| A new file takes the name of one that only a version uses | It gets a name of its own | `e2e/versions` |
| A page from before the versions is open, or the site goes back to one | The versions have a database of their own, so it opens and saves the projects as ever | `e2e/versions` |
| Someone deletes a project and brings it back, and its versions are gone, also because another tab cleaned up | They stay until the list closes. Then they are deleted | `e2e/versions` |
| The disk does not say whether a deleted project came back, and its versions are thrown away | Nothing is deleted without an answer. The next page finds out | `e2e/versions` |
| The page closes in the middle of an answer | The scene from before it is a version | `e2e/versions` |
| A script with an error is replaced, or its version looks like one that works | It is a version when something takes its place, never by itself, and has a mark and "with an error" in its name | `e2e/versions` |
| A friend empties a shared scene, or writes while someone else goes back | Going back is one change for everybody. What the friend writes at that moment stays | `e2e/rooms` |
| Someone deletes the wrong project | "Undo" is in its place until the list closes | `e2e/projects` |
| The disk is full, the browser keeps nothing, or a later version of the page changed the data | The page works. It says "Not saved" when a change is only in the page, and offers no projects when there is no place for them | `e2e/projects` |
| The browser needs seconds to open the projects, or never does, and the whole visit has none and keeps nothing | The page does not wait. When they come, the last one opens, or what somebody made until then becomes a project of its own. Until they come, a change says "Not saved" | `e2e/late`, `e2e/addresses-safari` |
| Only the files of the projects come late, and the page takes them for lost | The project opens and asks for them, and is whole when they come. A file that somebody drops until then is kept too | `e2e/late` |
| A link asks for a file, and asks again after each reload | Whoever gives it has the scene in their projects, with the file, and one who only looks keeps nothing | `e2e/projects` |
| A second tab with the same link, or with the one to edit or to look at a shared scene, asks for the file that the first tab has | It has the file, and what it changes is a project of its own | `e2e/projects`, `e2e/rooms` |
| Someone who only looked finds that the page kept something | It keeps nothing before the first change | `e2e/privacy`, `e2e/rooms` |
| The code is half written: an open bracket, an open string, a name cut in the middle | The last good scene, and no error while the text is still arriving | `unit/statements`, `e2e/build` |
| A finished line is followed by `\| op` on the next line | The part appears, then changes. It is not duplicated | `unit/statements`, `e2e/build` |
| A bracket or a quote sits inside a comment or a string | The statement still ends where it ends | `unit/statements` |
| The tool input is not valid, or does not match its schema | Claude gets the error back and tries again. The scene stays | `e2e/errors` |
| The network falls before the page has the client of the API | The page says that the connection was lost, and "Try again" works when the network is back, for a message and for the demo | `e2e/errors` |
| The script has an error | The line is marked, the message is shown, the last good scene stays | `e2e/editor` |
| The text that an edit wants to replace is missing, or appears twice | Nothing changes and Claude is told why | `unit/edit`, `e2e/errors` |
| The engine refuses the script after an edit, and Claude sends the same text again on top of it | The text stays in the script, Claude knows it, and corrects only what is wrong | `e2e/errors` |
| The key is wrong, has no credit, or hits a rate limit | Words that say which one, next to the way to fix it | `e2e/errors` |
| The connection drops in the middle of a script | The finished lines of a first scene stay, the rest is removed, and the person can ask again | `e2e/errors` |
| An answer is cut, needs too many steps or ends with a script that does not run, and the scene is lost | The last whole script that ran stays. When there was only the start lamp, the finished lines of a new script do, and never half of an edit. One sentence says why the answer ended and what is on the page | `unit/built`, `unit/problems`, `e2e/endings` |
| After such an answer the model does not know what was asked, or takes the script for a change by hand | It reads the message, the script and the sentence that the person read | `unit/conversation`, `e2e/endings` |
| Going back takes away a script that waits for a file, one that the person left with an error, or what a friend wrote in the meantime | They stay | `unit/built`, `e2e/endings`, `e2e/rooms` |
| The person presses stop in the middle of a script | They have seen the finished lines and keep them, also in place of a scene that was there. Undo brings that back, and nothing more is requested | `e2e/errors`, `e2e/endings`, `e2e/projects` |
| A script takes too long, or the engine crashes | The page keeps answering, says so, and the next script runs | `e2e/editor` |
| The engine arrives slowly, and the page says that the script took too long | It says that it waits for the engine. The time of a script starts when the engine is there | `e2e/patience` |
| A bad network loses a file of the page, the engine, the client of the API or the code of the rooms | Each one is asked for again, up to three times, with longer waits. A worker without its code is replaced | `unit/engine`, `e2e/lost-files` |
| A file of the page never comes, and the page looks ready and does nothing | It says that a part did not arrive, in sight and over no button, with a link to load it again. A message that was not sent is still there after that, also when the browser loads it again, and comes back once | `e2e/lost-files` |
| A file gets lost late, or before the styles arrive, when the loader of Next.js or nobody hears it | It is asked for again like any other | `e2e/lost-files` |
| The page breaks, for example without WebGL | It says so, with a button that loads it again | `e2e/lost-files` |
| Several files of the worker get lost one after the other | Each has its own tries | `unit/engine` |
| The engine did not come for the scene, and then comes for a message | The scene is built too | `e2e/lost-files` |
| A file is gone for good, because the site has a new version | The chat and the invitation say to copy the link and reload, and never that the connection was lost | `unit/problems`, `e2e/lost-files` |
| Someone writes while they invite and the code of the rooms or the server takes long | Nothing that they wrote goes away, and their friend sees it | `unit/shared-editing`, `e2e/lost-files` |
| The name of a friend lies on the text of the script, or pushes the lines below | It stands after the end of their line, and is cut where the room ends | `e2e/rooms` |
| A friend gets the link before whoever invites is in the scene, and then the two texts meet | Nobody gets the link before that. An invitation that cannot connect says so after 10 seconds, and can be tried again | `e2e/rooms` |
| Someone reloads while the invitation waits, and what they wrote is gone | The browser has kept it. When it keeps nothing, the address has the script from the click on, and again after each pause | `e2e/rooms` |
| Each new try of an invitation makes another room that nobody can delete | The next try goes into the same room. It makes another only when that one is gone | `e2e/rooms` |
| Whoever invites looks at another tab at once, and the page waits without connecting | An invitation connects in a tab that nobody looks at too | `e2e/rooms` |
| The connection of a friend never comes, and the page opens the shared scene for ever | After 10 seconds there is a way to leave, and the search has it from the start. The link stays in the address, and what comes late changes nothing | `e2e/rooms`, `e2e/lost-files`, `unit/commands` |
| A button looks ready and does nothing while a shared scene opens | It is off until the scene is there | `e2e/rooms`, `unit/commands` |
| Someone sends a message from the search, or copies the link, while a shared scene opens | Neither can be done until the scene is there | `unit/commands`, `e2e/lost-files` |
| A shared scene is deleted while a friend has no engine | The friend keeps the copy | `e2e/lost-files` |
| The code of the rooms does not arrive for a link to a shared scene | The page says from the start that the scene opens, takes no text that would be replaced, and a reload tries again | `e2e/lost-files` |
| The client of the API takes 25 seconds, or never comes | The message waits and goes out by itself, and the person can stop it | `e2e/lost-files` |
| The engine does not arrive after all tries | The page says so, and "Try again" gets it | `unit/engine`, `e2e/patience` |
| Someone writes a message before the page is awake | The words stay and can be sent | `e2e/lost-files` |
| An error of the page itself is told as a lost connection | It has its own words, and the console has the error | `unit/problems` |
| A scene grew for an hour, and its link, a reload, an undo or a friend needs more than 20 seconds to make it again | Only a change has a limit. What somebody already made takes the time it needs, and the person can stop it | `e2e/patience`, `e2e/rooms` |
| A change that was stopped takes the last good scene with it | The scene, its script and its downloads stay | `e2e/patience` |
| People, friends and a model change the script in an order that nobody thought of | In 1000 random orders every request ends, a script that would work now is not called slow without a try, the page ends with the scene of its script or with words that say why, and there is never a second worker | `unit/engine` |
| A scene without a limit never ends, and a friend, the person or the model waits behind it for good | A newer script gives it 20 more seconds | `unit/engine`, `e2e/patience`, `e2e/rooms` |
| The person stops a script of the model, and it starts again because the model finished writing it | One stop is enough, also when more lines come after the slow one, and the model reads who stopped it. Only an edit in the middle of a script runs once more when it is whole | `unit/engine`, `e2e/patience` |
| A stop while the scene of before comes back is told as a fault of the new script | It reads that it did not start, and it runs at the next try | `unit/engine` |
| The model waits for a scene that never ends, and its Stop does nothing | The first message waits for no scene, and Stop frees the page at once | `e2e/patience` |
| The model checks the parts of an earlier scene and does not know it | It reads that the scene is an earlier one | `e2e/patience` |
| The engine breaks in the middle of a scene, and the page says "Calculating" for good | It says so, and the next script gets a new engine. The real one breaks in the test | `e2e/patience` |
| The first line of an edit is slow alone, and the next one makes it quick | The whole edit is tried once, with a limit of its own. If it is slow too, the model reads that | `unit/engine`, `e2e/patience` |
| A model splits a scene that was too slow, as it should, and the second half is refused without running | What the engine finished since then can make it quick, so it is tried again | `unit/engine`, `e2e/patience` |
| A script is still refused after it worked, or a letter and its undo start a heavy scene again | What worked is not refused. The scene that was running goes on | `unit/engine` |
| A comment of a friend, above a slow line or at its end, takes the limit of time away from the script that the model just wrote, and the model waits for good | The limit stays while the code of a line of that script is there | `unit/engine`, `e2e/rooms` |
| On a small phone the buttons of the view lie over the words and their button | The words end before them | `e2e/patience` |
| A huge part or hundreds of copies | The camera frames it and it can still be turned | `e2e/editor` |
| A scene has thousands of copies, and the view says that it draws one of each | The count has the triangles of every copy, also of shapes that were there before the change | `unit/session`, `e2e/editor` |
| The person changed the script by hand before asking | Claude receives the script as it is now | `e2e/build` |
| The model copies an example that this engine refuses or reads in another way, or tries to open a file that the page does not have | The examples of its instructions run in the engine and give what they say, and nothing in them is about files | `unit/prompt` |
| The key leaks: into storage without consent, a log, or another site | It never leaves memory unless the box is ticked, and only `api.anthropic.com` can be reached | `e2e/key` |
| A script tag is injected into the page | The browser refuses to run it | `e2e/key` |
| A node of the scene is an instance, a group, a light or a camera | Copies are drawn where they belong, also when there is nothing else, and the rest is skipped | `unit/session` |
| A gesture writes the wrong place, loses a variable, or leaves ten steps after ten gestures | The part stays where the hand left it, and the text reads as if a person wrote it | `unit/change`, `e2e/hands` |
| A person deletes or renames a part, and the parts that are made from it break or go away too | They stay as they are. The deleted one goes on in the script under a name that the scene does not show | `unit/parts`, `e2e/parts` |
| Parts that are made from each other move together, and one goes twice as far, or a hole moves away from its pin | Every corner of every part lands where the hand put it, for moves, turns and scales | `unit/parts`, `e2e/parts` |
| The new name of a part has spaces or accents, belongs to another part, or means something in the language | It becomes the nearest name that works | `unit/parts`, `e2e/parts` |
| A name in a comment, a text, a material or an argument changes with the part | Only what means the part changes | `unit/parts` |
| A part called `deflector` looks like a definition, because it starts with `def`, and no hand can change it | It is a part, and a definition stays as it is | `unit/parts`, `e2e/parts` |
| A part is renamed to `PI` or `min`, and the script stops working | It gets the next name, `PI_2` | `unit/parts` |
| The number at the end of a name is so long that adding one changes nothing, and the page stops | It is part of the name, and the copy gets a number of its own | `unit/parts` |
| A new shape is inside another part, under the ground, or too small or large to see | It stands on the chosen part, or beside the scene when none is chosen, at a fifth of its size or so | `unit/parts`, `e2e/rest` |
| A new part gets the name of a hidden one that was deleted, and nobody sees it | It is on the screen | `e2e/parts` |
| Two parts move together, a third one that is not selected stands between them in the script, and the last one moves twice | Each one moves once, and the third one stays where it is | `unit/parts`, `e2e/parts` |
| On a slow computer, the scene from before a new part comes after it, and the part is not selected any more | It stays selected, and its numbers come with its scene | `e2e/parts` |
| A copy lies exactly on its part and nobody sees it | It is in the hand, or beside the part. A copy that is taken back was never there | `e2e/parts` |
| A person chooses a set of copies, and no key or button moves, turns, sizes, copies, renames or deletes it | It changes like a part, with steps after its `inst(...)`. One that a function or a list makes says that it has no line of its own | `unit/copies`, `e2e/copies`, `e2e/rooms` |
| A hand gives a set with a turned copy a size on one side only, or a mirror, and the script stops | Every side gets the same size | `unit/copies` |
| A person makes a forest smaller and its trees hang above the land, or larger and they go into it | It grows from under its lowest copy, also on a hill and on shelves | `e2e/copies` |
| A person wants one tree of a forest somewhere else, or gone, and can only change all of them | A second click takes the tree under the pointer, `N` the next one, and the script gets one step for it. The others keep their places and their names | `unit/one-copy`, `e2e/copies`, `e2e/rooms` |
| The script gets more trees or another land, and the change of one tree goes to another tree, or is lost, and nobody says so | The step has the place where the tree stood. The tree there keeps the change, and without a tree there the page and the engine say that it does nothing | `unit/plain`, `e2e/copies`, the engine test `one_copy` |
| In a shared scene somebody chooses one tree of a forest, and the line that showed a friend their choice goes away | The friend sees a line around that tree alone, also with another tree of the same forest in the hand | `e2e/rooms` |
| Someone deletes a set whose name another line counts with | The name is 0 there, and that line still works | `unit/copies` |
| A person copies a part and presses `X` for the axis before the copy is in the hand, and that deletes the part | The keys wait for the copy | `e2e/parts` |
| A person chooses many parts and one of them cannot be changed by hand | Nothing changes, and the button and the search name that part | `unit/commands`, `e2e/parts` |
| A click in the flat view goes through the nearest part and selects the one behind it | What is in front is selected, also when it is nearer than the camera | `e2e/parts` |
| A click right after `Escape` does nothing on a slow machine, because the handles are still in the picture | It selects the part | `e2e/parts` |
| A slip of the hand loses the selection of many parts | A click beside the parts with Shift changes nothing | `e2e/parts` |
| The person changes their mind in the middle of a gesture | The text is what it was, and there is nothing to undo | `e2e/hands` |
| The radius of one hole is inside a call, and the panel of the part does not have it | A second click chooses the face, and the panel has the numbers of the step that made it | `e2e/faces`, `unit/faces` |
| A number shapes other holes or parts too, and the person learns it when they have changed | The panel names them, or says how many places, before the change | `e2e/faces`, `unit/faces` |
| The second click takes the place of a drag, a handle or the camera | Only a click that does not move chooses a face, and never one on a handle or on the target of a hand | `e2e/faces` |
| The scene changes, and the panel is about another face than the one that was chosen | It finds the same face by the step that made it, or goes back to the whole part | `e2e/faces` |
| Nobody can reach a face or an edge without a mouse | F goes through the faces and E through the edges, Shift goes the other way, and Escape goes back one level | `e2e/faces`, `e2e/edges` |
| Somebody rounds one edge, and the script rounds others too | The page tries the name first, and writes it only when it changes that edge alone | `unit/rounding`, `e2e/edges` |
| Somebody goes to the next edge and types at once, and the edge of before changes | The numbers are off until they are those of the new edge | `e2e/edges` |
| An edge has no name that takes it alone, and the fields are gone without a word, or the panel answers with words of the script | They stay, turned off, and the panel says in plain words what would change too and what to do | `unit/rounding`, `e2e/edges` |
| A joint moved the part after the script made it, and no face of it has numbers | The page looks for the face where the script made the part | `unit/faces`, `unit/rounding`, `e2e/faces` |
| A round leaves so little of the side beside it that both count as one face, and the panel goes back to the whole part | A flat side is no strip of the round, however narrow it is | `unit/faces`, `e2e/edges` |
| The panel calls the heights of an extrusion "points" and "z0" | They are "bottom" and "top", in a chain too | `unit/faces`, `unit/operations` |
| Somebody paints one side, and another side gets the colour too | The page tries each word that the script has for it, and writes it only when it paints that side and no other. Without one it says so | `unit/coat`, `e2e/coat` |
| The colour of a side goes to another side after a turn, a new size or a round | It stays on its side, and later turns come after it in the script | `unit/coat`, `e2e/coat` |
| A colour for the whole part covers the sides that have their own | The sides keep it, and one button gives a side the colour of the part again | `unit/coat`, `e2e/coat` |
| A person drags through a hundred colours, and Undo goes back through all of them | One Undo takes back the drag | `e2e/coat` |
| "All facing up" is offered for a side that leans, or for a part that a joint turned | Only a side that looks one of the six ways in the scene has it | `unit/coat` |
| The panel calls a colour `rgb_0.86_0.45_0.20` | It shows the swatch, with the side that has the colour | `unit/coat`, `e2e/coat` |
| A click one point inside the rim of a hole chooses the part behind the hole | Near an edge of the chosen part the click is about that edge | `e2e/coat` |
| The ring makes a box larger, and the panel still has the size of before, so somebody prints it too large | Width, Depth and Height go with the hand. A simple shape gets its real size in its numbers, and no scale | `unit/sized`, `e2e/turn` |
| Somebody pulls one side, and the other side, a hole or a round goes along | Every corner stays or goes all the way with the side. When no number does only that, the side has no arrow | `unit/pull`, `e2e/pull` |
| A side is pulled past the other one, or into a hole | It stops at the last place that it could go to, and a typed number says that it cannot | `unit/pull`, `e2e/pull` |
| A pull is a hundred steps back, or Escape leaves half of it | One Undo takes it back, and Escape puts the side where it was | `e2e/pull` |
| A heavy part stands still until the hand does, or goes on for seconds after it | It goes after the hand, one place at a time, and of the places that wait only the newest one is asked for | `unit/engine`, `e2e/pull` |
| An edge that is round already gets a second round on top | The width of the round changes, and the other round edges stay | `unit/rounding`, `e2e/edges` |
| Somebody drags the chosen part, and the camera turns instead | The part goes with the hand. The background and the other parts turn the scene, and a click that does not move still chooses a face | `e2e/rest`, `e2e/faces` |
| A cup looks as if it stood on the table, and there is a hair of space under it, or it is in the wood | The engine finds no space at all, with a mouse and with a finger. On a slope or in a flat view the part goes freely and is not turned | `e2e/rest` |
| Two fingers zoom, the first one lands on the chosen part, and the part moves | The part goes back, and the camera has both fingers | `e2e/rest` |
| A copy, or a part on a joint, does not follow the hand, and nobody knows why | The scene turns, and the view says why | `e2e/rest` |
| Somebody turns the camera under the ground, and "Frame all" shows the scene from below again | It goes back to the corner, and keeps every look from above | `e2e/rest` |
| Somebody flattens a box by hand, and the panel says that it is 1 high, so 0.2 makes it 0.02 | Color, width, depth and height come first, and they are those of the part. The base stays where it was | `unit/extent`, `e2e/panel` |
| A wider cylinder becomes an oval, or a new width leaves a scale over the number that the script has | The number of the script changes, and what is round stays round | `unit/extent`, `e2e/panel` |
| A new width makes an oval of a hole or of a round corner | The part grows by its own number. Without one, the measure is shown and nobody can write in it | `unit/extent`, `e2e/panel` |
| Somebody chooses a plate with 100 holes, and nobody can change its measures for seconds | The page learns which number gives which side from the same plate with one hole. A hole that reaches a corner counts too | `unit/extent` |
| A part that is turned shows the box around it, and a person gets a width | The measures are those of the part before it was turned, and a person has only a height | `unit/extent`, `e2e/panel` |
| Somebody gives a heavy part a new width, and the field goes back to the old one until the engine is ready | The new number stays, from the moment the hand lets go. It goes back only when the part cannot have it | `e2e/panel` |
| Zero, less than zero or a word takes the part away | The field goes back, and the script stays | `unit/extent`, `e2e/panel` |
| Somebody who writes scripts has to open the numbers again for every part | They stay open for the next part and the next visit | `e2e/panel` |
| One drag fills the undo history with every pixel | One undo takes back the whole gesture | `e2e/hands` |
| Undo comes before the engine has answered the gesture, and takes the step before it too, or the answer writes the gesture again | Only the gesture goes back, and a late answer is for nobody. Redo brings back a side that was pulled | `e2e/undo-early` |
| Undo after several gestures brings back a text that was never there | Undoing everything gives the first text and redoing everything gives the last, byte by byte, in random sequences with fixed seeds | `e2e/undo` |
| The scene of one gesture arrives in the middle of the next | The part stays in the hand | `e2e/hands` |
| Someone drags the target of a hand, and the arm waits for the script or leaves a step for every pixel | The arm bends at once. The script changes once, when the hand lets go, and only in the words of the target | `unit/session`, `e2e/reach` |
| The target goes where the arm cannot, and the arm comes apart, or a refused drag takes away what can be done again | The arm waits at the last place that it reached, the page says "out of reach", and "Redo" is still there | `e2e/reach` |
| The hand moves, and the ball that shares its variable waits, or stays there after Escape | It goes with the hand, the page names it, and Escape puts both back | `e2e/reach` |
| What shares the variable takes the engine long, and the arm stops with it | The arm goes on alone, and the rest comes when the hand lets go | `e2e/reach` |
| Two drags come faster than the script of the first, and one of them is lost or moves the camera | They are two steps, in their order | `e2e/reach` |
| A friend writes while a target is in the hand, and the arm jumps back or their words are lost. Or a friend who can only look has a handle that does nothing | The arm stays in the hand, both changes stay, and an undo takes back only the target. Who can only look has no handle | `e2e/rooms` |
| The code that moves joints gets lost on the way | It is asked for again, and the handles come later | `e2e/reach` |
| A scene that moves stands still on the page, and nobody hears that it moves | It plays, and a bar at the foot of the view has the time. A still scene has no bar | `e2e/play` |
| A page plays for a person who asked the system for less motion | It waits at the start until they play it | `e2e/play` |
| A page that shows a still scene, or one that is stopped, keeps drawing and empties the battery | It draws nothing until something changes | `e2e/play` |
| Someone without a mouse cannot stop it or choose a moment | The button and the bar work with a finger and with the keys | `e2e/play` |
| Someone stops at a moment to look at it, changes a number, and is back at the start. Or the script has an error for a moment, and the motion is gone | The time stays, also while the last scene that worked is on the screen | `e2e/play` |
| A part that moves runs out of the hand that takes it | The motion waits while something is in the hand, and goes on after. The part is where it was let go, at that moment | `e2e/play` |
| The picture between two moments is not the one of the script, or a wheel shakes on its axle | Every corner is where the script with that number has it | `npm_motion` |
| The camera fits the first moment, and the rest of the motion is out of sight | The whole motion fits in the view | `e2e/play` |
| The space bar plays while a person writes a script or presses another button | It plays only when it means nothing else | `e2e/play` |
| The model says in the chat that a fan turns, and the page shows a still one | What the model writes plays as soon as it is there, with the bar | `e2e/play` |
| A model looks while the scene plays, and sees some moment in the middle | It sees the first moment, and is told so | `e2e/look` |
| The model says that a hole has 10 mm, and it checked nothing: the tool that measures only repeats the size of the part | The check of a part has its holes, its flat faces and its thinnest walls with their place | `unit/session` |
| A number of the request did not come true, and nobody notices | The model writes what should be true, and the engine answers with the value that the scene has | `unit/session`, `e2e/build` |
| A comparison with a spelling mistake counts as one that is false, and the model corrects a scene that is right | It says that it cannot tell, and why. The others keep their answer | `unit/session` |
| A sharp edge is close to nothing thick, and the model "repairs" it | It is on a line of its own, which says that it is no fault | `unit/session` |
| A panel with 200 holes fills the conversation, or a very fine part keeps the engine busy | Holes that are alike share a line, the answer has a limit, and what was not measured is named | `unit/session` |
| The holes of a smoothed plate are not measured, or some of them are missing | Each one has its size and its place, also when the plate leans | `unit/session` |
| Measuring changes the script, the scene or the history | It works on another scene, and one undo still takes back the whole turn | `unit/session`, `e2e/build` |
| The model compares a number that was right before it changed anything, and says that the request is done | The answer says that it was true before the change too, and does not call that a mistake | `unit/effects`, `e2e/build` |
| A change puts a part into another one, takes it off what holds it, or sinks it as it grows, and the model does not look | The report of the edit names the two parts. It says nothing when all is well | `unit/effects`, `e2e/build` |
| The report cries wolf: about a post in the ground, a part that takes the place of another, or a scene that is taken apart | It stays silent about them | `unit/effects` |
| A script leaves a mug in the air because its table has no place, the report is silent, and the model says that all is well | The report names what nothing holds, also after the first script, and again when a repair moves it and it is still in the air | `unit/effects`, `unit/conversation`, `e2e/build` |
| The model "repairs" a bird, or the bulb that the lamp of the start had in the air before the message | The line comes once and says that it may be on purpose. What the person already had in the air is not in it | `unit/effects` |
| A mug is full to the top: the tool that cut its inside is a part too, and its body and its handle are there alone and in the mug. The model looks and says that all is well | The report names them, with what to write instead, and names again what is left after half of a repair | `unit/effects`, `unit/conversation`, `e2e/build` |
| The model "repairs" a lid, a peg, a tool with a colour of its own, a wheel that another one is made from, or what a person wrote | It hears nothing about those, and about pieces from before the message only when it changed them or the part that they are in. A scene without materials gets no line about its tools, because nothing tells them from pegs | `unit/effects`, `e2e/build` |
| With tens of thousands of copies the engine compares only some pairs, and the report says that the rest came apart | It says nothing about what touches | `unit/effects` |
| The script has an error, and the model takes the measures of the scene before it for new ones | They say that they are of an earlier scene | `e2e/build` |
| Somebody who does not write code finds code first, and with a keyboard cannot get past it | The chat has the column. The script opens with a click or a key, and stays as the person left it | `e2e/script-aside` |
| The script is closed, and nobody sees that it has an error | The scene says so, with a way to the line, on a phone too | `e2e/script-aside` |
| Somebody who only dropped a file reads the engine's own words about its edges | The scene says it in plain words, and the script has the full text | `unit/plain`, `e2e/script-aside` |
| Somebody looks for a way to add a part, and the only one is a small button far from the scene, or in another tab on a phone | A "+" on the scene opens the shapes as pictures, for a pointer, a finger and a keyboard | `e2e/shapes` |
| A new shape has no picture | A test names the command that takes it | `unit/parts` |
| The engine changes the words of a warning, and the page says nothing any more, or tells only the first one | A test asks the real engine for each of them | `unit/plain`, `e2e/drop` |
| A key means one thing in the 3D view and another in the text | Typing in a field never moves a part | `e2e/hands` |
| A download is empty or has the wrong format | A file that starts as its format says | `e2e/files` |
| Somebody prints a sign, and the parts of the file stand on an edge, float or lie over each other | "3D printing, laid flat" has each one on its best side, on z = 0, with a gap. "As in the scene" has them in place, with another name of the file, and a hidden part is in neither | `e2e/laid-flat` |
| A part is too large for the printer, and the person finds out there | The page says its name over the 3D view with either file, also beside an open script and on a phone, until the scene changes | `e2e/laid-flat` |
| A link loses characters, is cut, or was made to fill the memory | The same scene opens, or the page says that the link is damaged | `e2e/files` |
| Someone turns the scene to the part that they ask about, hides what is in front, and the link shows the whole scene from its usual side | The link opens from the same place, with the same parts hidden. A view that cannot be read is left out, and the scene opens | `unit/share`, `e2e/link-view` |
| Claude builds a new scene, and its last part is cut off at the edge of the view | The camera makes room for it, also when it fits in the box around the other parts | `unit/camera`, `e2e/build` |
| On a phone the round buttons lie over the end of a wide scene | The scene ends before them, and is as large as it was but for a few parts in a hundred | `unit/camera`, `e2e/build` |
| On a phone the arrow that sends a message shows over the numbers of a part or over the script | Nothing of the chat shows through another tab | `e2e/panel` |
| The camera moves by itself while a person edits, so a part that shrinks looks as if it grew | The camera moves only when the person asks, when Claude builds a new scene, or when a change by Claude ends out of sight | `e2e/editor`, `e2e/hands`, `e2e/build` |
| The view, the swatch and the engine's own render show three different colours | The mean colour of a face lies between the other two | `e2e/colour` |
| The end of a long line is out of sight | It goes on in the next row, under its own text | `e2e/editor` |
| Nobody can tell what the model did, or a step that failed looks done | Each step says what changed, opens its lines, and says when it did not work. The thinking stays | `e2e/chat`, `unit/diff` |
| The scene disappears while a script is written again, because it starts with numbers and functions, or because it has an error | The scene of before stays until the new one has a part, says that it is the one of before, and is the one that gets downloaded. A script that ends empty leaves an empty scene | `e2e/scene-stays`, `e2e/rooms`, `unit/engine` |
| A long wait looks like a stuck page, or the log says that the model thought for 1 second after a minute | The line says what is worked out and counts the seconds, which a screen reader does not read one by one. The log has the time that the person waited | `e2e/waits` |
| The company that answers does not send titles for the thinking, or refuses to | The time alone is there, and an account that may not use them is asked again without them, once | `e2e/waits` |
| One mistake looks like many, or one that the model corrected looks like a failure of the answer | The looks after a script that failed are one line with it, and it stops looking failed once a later step corrects it. A change that was never made stays a failure | `e2e/work` |
| The steps push the answer out of sight | They fold into one line when it ends, except a failure that stayed, and the first words of the answer are in sight | `e2e/work` |
| A list in an answer comes out as raw text | It is a list, also one inside of another. Nothing else from Markdown changes | `e2e/chat` |
| A part goes along with the message, and the person does not know | The message shows it, and it can be left out | `e2e/chat` |
| The demo passes for something that Claude wrote | It says that it is scripted for as long as it is on the screen | `e2e/demos` |
| A demo stops building, says a number that is not true, or changes a part that it says it left alone | Each step of each demo runs in the engine, and each number and each part is compared. The page plays one to its end | `unit/demos`, `e2e/demos` |
| A slow computer makes a demo longer, or leaves no time to read | Late pieces catch up, and the pauses stay | `unit/replay` |
| The picture of a demo shows an older scene | It names the script that it shows | `unit/demos` |
| Somebody with saved work opens the address of a demo, and the demo takes its place | The demo has a project of its own, and the work is there with its last edit | `e2e/demos` |
| A reload plays the demo again over what the person made of it | The address asks for the demo once | `e2e/demos` |
| An old or wrong name of a demo in the address breaks the editor, or a demo takes the place of a scene that somebody sent | The editor opens as always, and what follows `#` goes first | `e2e/demos` |
| A demo loses the file that came with its first request | It is in the project of the demo, also after a reload | `e2e/demos` |
| The film on a card costs a phone data, or moves for who asks for less motion | It comes only for a large card, plays five seconds without sound, and stops | `e2e/demos` |
| A demo brings a camera and nobody sees what it sees, or it moves the view of who asks for less motion | The view goes with it, and stays for them | `e2e/demos` |
| Nobody finds the demos after the first three | "More demos" opens the others, and the keyboard goes on from there | `e2e/demos` |
| A demo from an address uses up the free message of the day | The next message still gets its answer | `e2e/trial` |
| A visitor pays for demos that they do not watch | The page gets a demo when somebody chooses it | `e2e/demos` |
| A demo goes on after the person stopped it, or takes their next change away | The next request does not come, and the scene is theirs | `e2e/demos` |
| The page was quiet for a while, and the first click waits ten seconds for a connection that is dead | The click is answered at once | `unit/awake`, `e2e/build` |
| The free trial is open by mistake, or stays open when it cannot count | It is off unless one variable says `on`, and closes when anything is missing | `unit/trial` |
| Someone uses the trial as a free Claude for something else, or without end | The server chooses the model, the tools and the instructions. Each person, each day and each month have a limit | `unit/trial` |
| A scene that takes many steps uses up the messages of a person | Only what the person sends counts, also when the conversation starts again in the middle | `unit/trial`, `unit/conversation` |
| Someone sends only results of tools, never ends a message, or asks for the most expensive answer at every step | After 24 requests it is another message. A person and a day cannot cost more than 2 cents for each of their messages, and 2 cents on top | `unit/trial` |
| Many requests at the same moment pass the ceiling together, or an answer that broke is not counted | Each one reserves its highest price first, and only gives back what it can prove it did not spend | `unit/trial` |
| A person improves a scene many times, and the conversation gets too long for the trial | It starts again by itself with what still matters, also in the middle of an answer | `unit/conversation` |
| The conversation starts again, and the model no longer knows which part “a bit more” is about | The part that was selected stays beside each message | `unit/conversation`, `e2e/conversation` |
| Two changes of one part do not add up, an undo takes back more than the last one, or a change by hand is lost | Each message goes with the script as it is now | `e2e/conversation` |
| The part of before is named after something else can be meant | It gives way to a new selection, to another part in the text, to work on another part, and to a part that is gone | `unit/conversation`, `e2e/conversation` |
| A part is taken out and another one gets its name, or another scene has one, and the model is told that it was selected before | It is only the one of before when an undo brings it back. A change by hand keeps it | `unit/conversation`, `e2e/conversation` |
| Another account, or another company at OpenRouter, gets what the person wrote to the one before it | It gets the scene and the name of the part. The words go only where a box says so before anything goes out: it is ticked for an account that the person connects, and empty for another company in the same account and for the free messages. The thinking, the pictures of the scene and the work never go | `unit/conversation`, `e2e/conversation`, `e2e/trial` |
| Somebody takes the tick out, and it is back after the dialog closed or they chose the other way to connect | It stays out until they connect an account or put it back | `e2e/conversation` |
| Somebody connects an account, does not know that their photo goes along, and adds it again | The box names the picture | `e2e/chat-pictures`, `e2e/trial` |
| Somebody downloads the conversation to show a problem, and their key is in the file: the one in use, one that a service repeats, or one that they wrote in a message | The page takes out every key that it had, and everything that looks like one. The codes of shared scenes and of assistants go too | `unit/record`, `e2e/export` |
| The file misses what went wrong: a try that failed, an answer that was stopped, or what was said before the conversation started again | Every request is there with its error, and a step that never ran has the text that had arrived | `unit/record`, `e2e/export` |
| A photo tells a company where it was taken, or is so large that the request is refused | The page draws it anew and smaller, and nothing of the camera is left in it | `e2e/chat-pictures` |
| On the free trial the pictures of a person leave no room for the model to look at the scene | They share a part of the room that is left beside the longest text and the heaviest look | `unit/conversation` |
| The conversation starts again and the model builds without the picture that it should follow | It is in the first message of the shorter one | `unit/conversation`, `e2e/chat-pictures` |
| Someone wants a reference and gets a texture, or the other way round, or loses the text in the field over it | The field says what it does while the file is over it, and keeps its text | `e2e/chat-pictures` |
| A picture is lost when the message waits for a key, fails or is stopped | It goes back into the field, or out again with the next try | `e2e/chat-pictures` |
| Someone with a slow phone sends a message while its pictures are made ready, and nothing happens | The button shows that it waits, and the message goes out by itself. It stays when a picture is of no use or the person writes on | `e2e/chat-pictures` |
| Ten pictures push the button to send off a phone | They are in one row that moves sideways, and the page says how many it left out | `e2e/chat-pictures` |
| Another company gets the pictures of the messages before it | They go with the earlier messages, only with the tick that names them | `e2e/chat-pictures` |
| The page forgets the pictures on a reload, and the model answers as if it saw them | The page and the model both read that they are gone | `unit/conversation`, `e2e/chat-pictures` |
| An answer changes the scene and then fails, and the picture of the scene takes the place of “Try again” or of the ways to connect | The picture stands above the words about what went wrong | `e2e/chat-pictures` |
| The picture of the scene cannot be made, or is black because the graphics card went away in the middle of it, and the page stays busy or shows it | The answer ends as it would without it | `e2e/chat-pictures` |
| The picture of the scene arrives below the end of the conversation, and nobody sees it | The conversation follows it, unless the person scrolled up | `e2e/chat-pictures` |
| The file shows a problem, and nobody can repeat it without paying | The command writes the answers, and playing them ends in the same script with the same failures | `unit/record` |
| Another tab changes the kept key while this one reads or writes it, or a page of an earlier version does, and the key passes for the account before it | The key and its account are one value. A key alone is a new account | `unit/connection`, `e2e/conversation` |
| Another tab disconnects or keeps another key while this one reads the old one, and the old one comes back | Reading writes nothing, so what the person decided last stays | `unit/connection`, `e2e/conversation` |
| A friend in a shared scene, or its document, gets the conversation | Only the script travels | `e2e/conversation` |
| The new account answers nothing, and the conversation is lost | It stays with the account that had it, and the choice is there again | `e2e/conversation` |
| The browser keeps a conversation that nobody asked it to keep, or keeps the thinking, the work of the tools or a key with it | It is off until the person turns it on for a project, and has only whole messages, their parts and up to 6,000 characters | `unit/conversation`, `e2e/conversation` |
| A conversation that was cleared or turned off is still on the disk, or gets into a copy, a link or another project | It goes with the click, and stays with its own project | `e2e/conversation` |
| Claude is overloaded, also when it says so only after a 200, or our own instructions do not load, and the tries use up the messages of a person | A message that nobody answers is given back, and the page says that Claude cannot answer right now, with "Try again" | `unit/trial`, `unit/conversation`, `unit/problems`, `e2e/trial` |
| The gateway is out of reach, and one person who tries again and again closes the trial for everyone until the next month | What a lost request may have cost stays with the person and the day too, so about 11 tries end the day of that person and the others go on | `unit/trial` |
| An answer stops too early without an error, and the page asks three times by itself and blames a change that could not be read | It asks once and says that the connection was lost, with "Try again" | `unit/conversation` |
| Claude ends its turn without a word, or stops for a tool and names none, and the API refuses the conversation from then on | Nothing empty is sent, and the conversation goes on | `unit/conversation` |
| Claude refuses the conversation, and each "Try again" uses up another message | The page says so and offers an account, which starts a new conversation. There is no "Try again" | `unit/trial`, `unit/problems` |
| The first answer to a message cannot be read, or the conversation starts again after the model only looked, and the message counts again | The page says that a request goes on, so it counts once. The model knows that it already began | `unit/conversation`, `unit/trial` |
| The text for the model shows a call that the engine refuses | Every call in it runs in the engine | `unit/prompt` |
| One call to the counter fails or gets lost, and the person waits five minutes for a lock that nobody holds | The lock goes back in every case, tried twice. What was added is never added again | `unit/trial` |
| The person stops the answer, or leaves before it begins | The lock goes back at once, and the message counts | `unit/trial` |
| Two people behind one address read about a message that the other one sent | The words speak of the network | `unit/trial`, `unit/problems` |
| The day, the month and the year end while people ask | Every count starts again, and an answer from before is paid where it began | `unit/trial` |
| A service fails, before an answer or in the middle of one, and the log does not say which | One line names it and its status, and nothing that anyone wrote | `unit/trial`, `unit/rooms` |
| The free messages end in the middle of a conversation | The page says whether the person or everyone used them up, and when they come back on the clock of the reader. It shows how to connect, and the message goes out after that | `unit/trial`, `unit/problems`, `e2e/trial` |
| The site has no free trial | The first message asks for a connection, and nothing is lost | `e2e/key`, `e2e/connect` |
| Connecting OpenRouter loses the scene, or the browser blocks its window | The scene never leaves the page, and the button is also a link | `e2e/connect` |
| Someone else's code connects this page | A code without the state of this page is ignored | `e2e/connect` |
| The key of OpenRouter is stored | It lives in the memory of the page. A reload forgets it | `e2e/connect` |
| OpenRouter refuses the headers of the Anthropic client | They are not sent. The fake server allows what the real one allows | `e2e/connect` |
| GPT receives the signed thinking of Claude | The thinking of another maker is left out | `e2e/connect` |
| Two people write at the same moment, and a letter is lost or the texts drift apart | Both see the same text, with every letter | `unit/rooms`, `unit/shared-editing`, `e2e/rooms` |
| Two people drag a color, a size or a place of one part at the same moment, and the script keeps half of each: `color(0.125, 0.251, 0.816, 0.753, 0.251)` | The first one has it until they let go, leave or lose the connection, and the other one reads who has it. When both start before the pages hear of each other, one whole value stays, the same on every page | `unit/two-hands`, `e2e/rooms` |
| Someone undoes a value that a friend changed since, and gets both | The value of the friend stays, and undo goes on with the step before | `unit/two-hands`, `e2e/rooms` |
| A friend moves a key of a motion, and the sheet deletes or drags another key, which has the old time now | The hand follows the key itself. The sheet keeps a key that it could not change, and a hand that gives up leaves no two keys at one time | `unit/key-hand`, `e2e/rooms` |
| Undo takes back what someone else did, or a gesture that ends erases it | Each person only undoes their own changes | `unit/shared-editing`, `e2e/rooms` |
| A friend gives a part the name of a copy that is still in the hand, or takes away what it is a copy of, and the hand moves the part of the friend | The copy gets the next name and only it moves, or it goes away | `e2e/rooms` |
| A friend deletes or adds a line while the parts above and below it are in the hand, and the next step of the hand writes the old line again | Only the lines of the parts in the hand are written | `unit/diff`, `e2e/rooms` |
| A friend writes while a part is in the hand, and the part is drawn twice as far, or the part of the friend moves with the hand | The picture shows it where the hand has it, with its outline and its handles, until the hand lets go, goes back or is undone | `e2e/rooms` |
| The scene for one gesture comes after it ended, with another part in the hand, and the selection goes back to the part of before | What is in the hand stays selected, and only it moves | `e2e/rooms` |
| A number is typed right after `Shift+D`, and the copy is drawn where it began | It is drawn where the number says | `e2e/rooms` |
| A friend adds a line above a number or a color that somebody is changing, or takes the name of the copy that it belongs to | The change follows its part, or ends and changes nothing | `e2e/rooms` |
| The connection drops, goes silent, or ends because the server limits it | It comes back by itself with what both sides missed, and nobody sees the person blink | `unit/rooms`, `e2e/rooms` |
| Two people reach two servers, or the servers stop hearing each other | They see the same text and each other | `unit/rooms`, with a real Redis |
| The store is out of reach, or a server dies before it saved | The text is saved later, or by whoever else has it | `unit/rooms` |
| Someone with the link to look sends a change from a page of their own | The server refuses it. That link does not tell how to edit | `unit/rooms`, `e2e/rooms` |
| The code of a room ends up in a log, in an address or in `Referer` | It is after the `#`, and travels inside the connection | `e2e/rooms` |
| Another site opens a connection to a room, or makes rooms | The server refuses it | `unit/rooms`, `e2e/rooms` |
| Someone sends too much, too fast, or for other people | That connection ends and the others go on | `unit/rooms` |
| People who never stop use up the commands of the store | Servers that speak less after a while | `unit/rooms` |
| Someone fills the store with rooms from many addresses, and the free trial stops with them | All rooms together have a ceiling below the size of the store. New rooms stop first, with a sentence that says so | `unit/room-store`, `unit/rooms` |
| Someone shares a finished scene on Friday, and their friend finds nothing on Sunday | A room lasts 30 days from its last use, also when nobody changed it | `unit/room-store`, `unit/privacy` |
| Rooms that nobody changed fill the store for a month | When half of the space is taken they last a day. A visit never takes days away | `unit/room-store`, `unit/privacy` |
| The store is silent for a while, or a connection to it dies without a word | Whoever waits for an answer gives up after 4 seconds. A connection that owes one for 2 seconds is replaced, so a dead one keeps nobody out | `unit/room-store`, `unit/rooms` |
| The store is silent when the last person leaves, or someone comes back in that moment | The server stays awake until their words are kept, and whoever comes meanwhile finds them at once | `unit/rooms` |
| The store refuses what the last person wrote, or has no space for it | It is tried three times, and then handed to another server that has people in the room. When there is none, one line of the log says that the words are lost | `unit/rooms` |
| A delete takes long, or its answer gets lost | The page may say that the scene was not deleted. When it is gone after all, everyone hears it, on every server | `unit/rooms` |
| A change that is sent again takes more space than the ledger knows | The room is measured again after a connection broke | `unit/room-store` |
| Someone wants a shared scene gone, and it comes back when a page that still has it writes | It is deleted for everyone after a second click. What arrives late does not bring it back, and each person keeps a copy | `unit/room-store`, `unit/rooms`, `e2e/rooms` |
| A tab that nobody looks at holds a connection for days | It leaves after 20 seconds and comes back with everything | `e2e/rooms` |
| Following a person takes the camera away for good | Any movement by hand ends it | `e2e/rooms` |
| The server keeps who people are, or the page about privacy says something that is not so | A test for each thing that it says about the store, cookies and storage | `unit/privacy`, `e2e/privacy` |
| The count of visits tells something about a person: an address, a code, the browser, their words, or that two things were done by the same one | The page sends one name of a short list, alone. The store only gets a day and that name | `unit/visits`, `e2e/visits` |
| Someone who asked not to be followed is counted | With Do Not Track or Global Privacy Control the page sends nothing, and the server counts nothing when only the headers say it | `e2e/visits`, `unit/visits` |
| A visit counts twice, because the person did a thing twice or opened another project | Each name goes once until the page is loaded again | `e2e/visits` |
| The count delays the first scene, or the page breaks when it is blocked, lost or refused | It starts after the first scene is on the screen, and nobody hears how it went | `e2e/visits` |
| A script or another site makes the numbers up, or uses up the commands of the store that the rooms and the free trial need | Another site is refused, a name that is not in the list costs nothing, and a name stops at 1200 in a day, also when all arrive together or the store does not answer | `unit/visits` |
| A copy on someone's computer, a preview or a test counts in the store of the real site | Only production counts. Everything else gets the same answer | `unit/visits` |
| The store is out of reach, or the site has none | The answer is the same, and nothing is written in the log | `unit/visits` |
| The numbers stay for ever | Each day ends by itself 400 days later, at midnight, so its end does not tell when somebody came | `unit/visits` |
| A tip covers what the person wants to click, leaves the screen, or repeats what the button says | It finds a free place next to its control, and a button with its name on it has none | `unit/place`, `e2e/tips` |
| A tip blinks under a hurried pointer, or stays after its control is gone | It waits for a pause, and closes with `Escape`, a key, a click or a scroll | `e2e/tips` |
| A tip opens by itself, because the page changed under a pointer at rest or gave the focus back | It waits for the pointer to move, or for a key that goes to another control | `e2e/search` |
| Only a mouse can open a tip | The keyboard and a long touch open it too, and the long touch presses nothing | `e2e/tips` |
| A tip says something about the language that the engine does not do | Names, arguments and sentences come from its reference. A reference with another form stops the build | `unit/operations`, `e2e/tips` |
| The same action has another name or key in the button, the tip and the search | They read one table | `unit/commands` |
| A person does not know the name of an action | Common words find it, and words that no action has go to the model | `unit/commands`, `e2e/search` |
| An action becomes possible while the search is open, and Enter runs another one than the person chose | The choice stays on its action, wherever the list puts it | `e2e/search` |
| An action cannot be done now, and nothing happens | Its button and the search say why | `unit/commands`, `e2e/tips`, `e2e/search` |
| A shortcut takes a key from the person who writes | Only the search and the explanation work there | `unit/commands`, `e2e/hands` |
| The page says "Copied" and nothing was copied | The button says what really happened | `e2e/touch` |
| A number that runs to its new value stops next to it, or runs after the hand that typed it | It ends at the exact value, and the hand sees its own number at once | `e2e/touch`, `e2e/hands` |
| Someone pastes another scene over the script, and the camera stays where the last one was | A script that is replaced whole is a new scene, and the camera goes to it. A smaller change leaves the camera alone | `e2e/editor` |
| The script waits for a file, and when it comes the new scene is outside the view | The camera goes to it if the last scene was whole in the view. A near view stays, and so does one that somebody chose in the meantime | `e2e/editor` |
| The machine draws few frames, and a movement ends between two of them | The end is the same: the exact number, and the shadow of the place where the part is | `e2e/touch`, `e2e/editor` |
| Movement bothers the person | With less motion in the system, everything is at its end at once | `e2e/touch` |
| Everything has the same light, so a shape looks flat | One side is in the light and the other is not, the shadow lies on a bright floor, and metal shows something | `e2e/light` |
| The shadow of a large scene has an edge like a cut in paper | It is sharp where a thing stands and soft far from it | `e2e/light` |
| The soft edge of a shadow has grain, which hides what is under it | It goes from dark to light without a step back | `e2e/light` |
| The shadows of still things tremble while someone moves another part, because the scene has another size in each frame | They stay as they are | `e2e/light` |
| Dark things and leaves come out darker and more vivid than in a photo with the same light | They keep their light and their gray | `e2e/light` |
| The light of the room reaches the inside of a box, a corner or the space under a chair as if nothing were around | It loses the part that something hides, and an open wall keeps all of it | `e2e/light` |
| A computer without a graphics card has to draw the scene twice for that, and a turn of the camera stutters | It leaves that out while the camera moves or a shape changes, as when someone drags a number, and draws it when that stops | `e2e/light` |
| A computer that was late once, as while the page opens, draws like that until someone loads the page again, and the light also jumps after a click | A click changes no light, and the page draws everything again as soon as the card is quick with it | `e2e/light` |
| A part that one can see through loses its shadow, because the drawing that looks for corners leaves it out | It has the shadow that it had, and it hides nothing of the room, also when it is one part with something solid | `e2e/light` |
| Someone puts a lamp in a room, and nothing on the page changes, or everything goes black | The day ends there: the lamp and its light on the floor are the brightest, and one still reads the shape of what is far from it. A script with a sun keeps the day | `e2e/light` |
| The light of a lamp goes through its shade | The shade keeps it in, unless it glows itself, as paper or a bulb does | `e2e/light` |
| The last part goes, and its shadow stays on the floor | An empty scene has no shadow | `e2e/light` |
| A shadow stays where a part was, because it is drawn only when the scene changes | It goes with the part while someone moves it, and it is right after a part arrives | `e2e/light`, `e2e/editor` |
| The floor passes for a part | It cannot be selected, and it is in no download | `e2e/light` |
| A scene is small in the middle of the view, because the box around it is mostly empty | The camera goes as near as the shapes allow | `unit/reach`, `e2e/light` |
| A thing is small in a view along an axis, because the camera allows for a depth that this view does not have | It fills the view | `e2e/light` |
| The model judges a picture that the person never sees: other colours, an outline, a part that is hidden | It gets the scene in the light of the page, whole, and the view of the person stays as it is | `e2e/look` |
| The model asks for a part and gets a picture of the wall, the tube or the curtain that hides it, however thin or small the part is | The part is shown alone, and the answer says so. What stands behind glass is not hidden | `e2e/look` |
| The model asks for one of many copies, by any name that the engine gives, and gets an error or a picture without them | It sees the copies and reads that it sees all of them. A copy that does not exist is an error | `e2e/look` |
| The model looks right after a change by hand, and gets the scene of before | It waits for the engine. When the script has an error, it reads that the scene is an earlier one | `e2e/look` |
| A conversation starts again, and a picture of one part passes for the whole scene | The picture keeps the question and the words that came with it | `unit/conversation` |
| Without a graphics card each look stops the page for seconds | The room is baked once and the scene is kept between looks. After a slow one the engine draws the next ones. The picture for the list of projects does not count, and waits for no slow card | `e2e/look` |
| Each look at glass leaves memory taken on the graphics card | The second round of looks makes nothing that stays | `e2e/look` |
| Feet, screws or a wire that a person sees in the picture are called too thin, and the model gets one without them | They are in it, alone when others hide them | `e2e/look` |
| A sheet of paper that nothing hides, or an open sheet from behind, gives an empty picture and words that blame other parts | It is shown from the side where it is largest, or in the whole scene, and the answer says so. Of four views it names only the ones without it | `e2e/look` |
| The engine draws one of many copies, and the model thinks that the others are missing | It reads how many there are | `e2e/look` |
| The page is in the background, or cannot draw, or loses the graphics card in the middle of it, and the model waits for a picture or gets a black one | It gets one without a frame of the browser, or the preview of the engine with words that say so | `e2e/look` |
| The graphics card crashes or loses its memory, and what comes back has black metal, no shadows, no image or no background | The person and the model see the same as before | `e2e/look` |
| One picture takes most of what the free trial allows for a conversation | It gives up detail, then size, until it is light | `e2e/look` |
| The page keeps the machine busy while nobody does anything | It draws nothing while nothing changes | `e2e/light` |
| Someone drops a file and the browser leaves the page to show it, or writes it in the middle of the script | It becomes a part beside the scene, in one step to undo | `e2e/drop` |
| A model in millimetres is a thousand times too large, and a logo of 100 points hides the scene | A size that says nothing about the scene is changed to one that does. A size that somebody chose stays | `unit/files` |
| A glTF has its numbers in a file beside it, and is refused | Dropped together they are one file. Alone it says what it needs | `unit/files`, `e2e/drop` |
| Who opens a link has the file under its own name, and the page of before changed it | The page finds it by what it would call it, so the script stays | `unit/files`, `e2e/drop` |
| A drawing of 100 mm lands in an empty project in millimetres and is half a millimetre wide | It has the size that it says, in any unit. One that says none gets the same one in every unit, which a person can see | `unit/files`, `e2e/drop` |
| A drawing that says 20 mm lands beside a part of 6 mm and comes in ten times smaller | It keeps the size that it says. One that says none still gets a size that fits the scene | `unit/files`, `e2e/drop` |
| Ten drawings that come together get larger and larger | They have one size | `unit/files` |
| A file called `_logo.svg` or `PI.svg` makes a part that nobody sees, or a line with an error | The part gets a name that works | `unit/files` |
| An OBJ in metres is one dark point in a scene in millimetres | A model of a format without a unit gets a size that fits, when its own says nothing | `unit/files` |
| An OBJ with its height along Y lies on its back, and one along Z would be turned by a guess | One of Blender or Maya comes in with `yup=true` in its line, and the page says so. Any other stands as the file is. "Y up" on the part turns it in its place, in one step to undo | `unit/files`, `e2e/drop` |
| A message that only tells something looks like an error, in red, and interrupts a screen reader | It is in the quiet colours of the page, and the log reads it when it is its turn | `e2e/drop`, `e2e/rooms`, `e2e/projects` |
| A glTF with nonsense in it, or a file that is gone by then, stops every file after it until a reload | It is refused by its name. The others of the same drop and the next ones land | `unit/files`, `e2e/drop` |
| Wrong bytes come under the name that the script waits for, and the right file gets another name | They are refused, and the name stays free for the right file, also for who can only look | `e2e/drop`, `e2e/rooms` |
| A glTF with a very large file beside it fills the memory before it is refused | The sizes are added up before anything is read | `unit/files` |
| A file arrives while someone moves a part, and the move is lost with an error | The file lands, and the part stays in the hand | `e2e/drop` |
| A part lands inside one that is hidden | It lands beside that one too | `e2e/drop` |
| Who has no mouse, or can only look, reads that a file is missing and cannot give it | The message opens the choice of files | `unit/commands`, `e2e/rooms` |
| The model does not know what `load("chair.glb")` is, and writes the scene without it or names a file that nobody has | The instructions say what it is and to keep it. Whether a real model does so is not measured | `unit/prompt` |
| The 33rd drawing displaces the first | All 33 stay available after a script error, undo and redo, or a change of engine | `unit/files`, `e2e/drop` |
| The engine has no memory left for a file, or stops on it, and the page thinks that it has it or starts the engine again and again | The page says it by the name of the file, and the script stays as it is. A new engine that cannot take it tries once | `unit/engine`, `e2e/drop` |
| Many files dropped together calculate the scene once for each, and the page is busy for a long time | The scene is calculated at the end, and once a second until then | `e2e/drop` |
| Someone opens another project while the page still reads their files, and 20 seconds later they land in the closed one | What the closed project still waits for ends there. Neither project changes, and the open one asks for a file of its own | `unit/engine`, `e2e/drop` |
| Someone opens another project and comes back, and the page asks for every file again, or gives a project the file of another one with the same name | Each project has its own files, also a copy and one that comes back with "Undo" | `e2e/projects` |
| Someone closes the page with a font in the scene, comes back, and finds no part of it | The files stay in the browser with the project | `e2e/projects` |
| Someone loads the page again right after a file came in, and the disk did not have it yet | The part comes on the screen when the disk has its file. After three seconds it comes anyway, and the page says which file is not saved | `e2e/projects` |
| The files of projects that are gone, or that no script names, fill the disk | They go with the project, and when it opens again. What a delete left behind goes when the page opens | `e2e/projects` |
| The disk of a friend in a shared scene gets a file that they never dropped | The files of the others never arrive. Only what somebody drops on their own page stays in their browser | `e2e/rooms` |
| The disk has no space for a file | The project is kept, and the page says once that it will ask for the file | `e2e/projects` |
| The site goes back to a version from before the files were kept, and it cannot read the projects | The files are in a database of their own | `e2e/projects` |
| Many projects with large files fill the memory of the page | The closed ones share a limit, and the one that was open longest ago gives its files up first. The open one keeps its own | `unit/kept` |
| A dropped part is not in the project, and a reload loses it | It is kept like any other change, with its file | `e2e/drop` |
| Two files have the same name, and one takes the place of the other in the scene | The second one gets another name. The same file again keeps its own | `unit/files`, `e2e/drop` |
| The engine starts again after a scene that was too slow, and has none of the files | Each new one gets them all | `e2e/drop` |
| Who opens a link sees an error of the engine about a file | The page says which file is missing, and the same file dropped there completes the scene | `unit/files`, `e2e/drop` |
| A friend who can only look is asked for a file, and the page takes none from them | It takes the file that the scene waits for, and no other | `unit/commands`, `e2e/rooms` |
| Someone wants to change what a sign says, and the panel has only its numbers | The words are a field beside them. The scene changes while they write, and all of it is one step to undo | `unit/words`, `e2e/words` |
| The number over a bar changes and the bar does not, because the value is in a list | It changes in the list, and the panel says before that the bar goes with it | `unit/words`, `e2e/words` |
| A field changes something else, because its value was calculated or the script gives it twice | What is not written in one place has no field | `unit/words` |
| Words with a quote break the script, or an empty text leaves a part that cannot be made | The script gets the other quote, and without words the old ones come back | `unit/words`, `e2e/words` |
| Someone changes a value that comes from a table, and the next reload has the old one | It is there with the name of its file, and nobody can change it | `unit/words`, `e2e/words` |
| Someone drops a table, the scene shows nothing, and they think that it is lost | It is a line in the script, in one step to undo, and the page says its name there and how many rows it has | `e2e/drop` |
| The names of the columns count as the first row, or a table of a spreadsheet is one cell for each line | The page finds the names, the separator and the mark of Excel, and writes the line that reads the numbers | `unit/files` |
| A picture called `sales.csv` becomes a table of nonsense, because the engine takes any text | What is not text, or has no rows, is refused by its name | `unit/files`, `e2e/drop` |
| An image lands upside down, in a mirror or stretched, or a wall in millimetres gets it a thousand times | It is as wide as the part, once and upright. One number in the panel changes its width | `unit/image`, `e2e/images` |
| An image on one face paints the whole part, or an image on one of many copies does nothing | The chosen face gets it, copies get it from the part that they are made from, and a part that cannot have it says why | `unit/image`, `e2e/images` |
| Undo takes the image away and leaves the part grey | The part has the material of before, with its colour | `e2e/images` |
| Someone sends a link of a scene with an image, and the friend gets an error in place of the scene | Before the link is copied, the page says which file stays behind. Whoever opens it sees the scene, with grey where the image goes | `e2e/images` |
| A leaf of a file is a green card, because nobody read that its image lets through what is behind it, or its holes still make a shadow | What is behind it shows as the file says, by the alpha or whole from a level on, in the view, to the model, in a video and in the file that somebody takes. A hole leaves no trace | `e2e/see-through` |
| What is called `.png` is no picture, or is too large for a graphics card | It is refused by its name, and nothing changes | `unit/files`, `e2e/images` |
| A table has `23,5`, or `"Rio, RJ"` with its comma, and the bars are wrong | The engine and the page read both as a spreadsheet does. A quote that never closes is refused with its row | `unit/files`, `e2e/drop` |
| A file cannot be read, is too large, or is of a kind that no script can use | The page says which one and why, and nothing changes | `e2e/drop` |
| Someone leaves after the code of the shared scenes came and before the connection starts, and the page stays in a dead scene | It has left | `e2e/lost-files` |
| Whoever invites looks at another tab at once, and holds a connection that nobody uses | It ends after 20 seconds, as for everyone | `e2e/rooms` |
| An invitation fails, the script grows over the limit, and the next invitation gives a link to the old script | It says that the script is too long, and gives no link | `e2e/rooms` |
| In a narrow window the shadings lie on the count of triangles | They go to the lower edge of the view, and the count gets shorter | `e2e/editor` |
| On a phone the bar pushes its last buttons out of the screen, because friends are there or the connection is lost | Every button is within reach | `e2e/rooms` |
| A saved picture has another frame than the screen, or the outline and the handles of what is selected | It is the view, 3840 points on its longer side, with only the scene in it, and its corners are as dark | `e2e/save` |
| The lines of a wireframe or of the floor almost go away in a saved picture, or a part that still grows is too small in it | The lines are as thick as on the screen, and every part has its full size | `e2e/save` |
| A picture without background has a halo, or its glass is a gray sheet on the next picture | The scene is drawn before black and before white, and the difference says how much each point lets through. On white, coloured glass has its colour | `unit/cutout`, `e2e/save` |
| The graphics card gives up on a picture of this size, or has no room for it, and an empty or a black one is saved | Nothing is saved, and the page says that it failed | `e2e/save` |
| The about page needs 3D to say what Alchemesh is, and a browser without WebGL shows a dark screen | The words, the way to the editor and a picture of the same table are there before any 3D | `e2e/about` |
| The lamp of the about page answers only a mouse | A finger lights an object first and opens it with the next tap. The focus lights it too | `e2e/about` |
| Nobody sees that the first screen of the about page goes on below, or that its objects open | A sign to scroll stands there until the first scroll, and the lamp goes from object to object and shows what a click does | `e2e/about` |
| The lamp of the about page goes on by itself while somebody uses the page | Its round ends for good at the first move, tap, key or scroll | `e2e/about` |
| The round of the lamp keeps a phone or a computer without a graphics card busy, and the rest of the page waits | It goes round once, stands still while nobody sees it, and ends as soon as the pictures take long | `e2e/about` |
| The machines of the about page keep a weak phone busy | When the pictures take long the scene gets lighter, and when that is not enough it stands still | `e2e/about` |
| The words of an object stay on the screen after the pointer left it | They go when the pointer goes, also when the lamp showed them first | `e2e/about` |
| On a phone the words of an object at the side are cut, or too small for a finger | They stay inside the screen, 44 pixels high, and a tap on them opens the object | `e2e/about` |
| Someone asked for less motion, and the lamp follows the pointer all the same | It moves only for a click, a tap or the focus, and then at once | `e2e/about` |
| A number of an object on the about page goes to an end where a part gets lost or the engine refuses the script | Every part is there at both ends of every number | `unit/about` |
| A reader changes an object, and the editor opens the one from before | It opens with the numbers of the reader | `e2e/about` |
| A machine of the about page stands still, or goes on where nobody sees it and warms the computer | It works while it is on the screen, and nothing is drawn after that | `e2e/about` |
| A number is changed on the about page, and the machine stops for good | It stands under the hand, and goes on when the number rests | `e2e/about` |
| A small file of the about page moves a part, or bends a person, in another way than the file says | At three moments it is where the loader of three.js puts it, up to a twentieth of a millimetre | `unit/about-files` |
| The machines of the first screen get so heavy that a phone waits for them | Together they stay under 1.2 MB | `unit/about-files` |
| Without WebGL a button of the about page offers a file that cannot be made | The objects are pictures, and only what works is there | `e2e/about` |
| Without a graphics card every picture takes long, and the lamp of the about page needs seconds to get to an object | It counts the time that passed, not the pictures | `e2e/about` |
| A machine of the about page opens in the editor with a warning | The engine has nothing to say about it, at both ends of every number | `unit/about` |
| A number of the about page seems dead, because the engine is still on its way | The page says that it works on it, until the machine has changed | `e2e/about` |
| The link of the person moves all the time, and nobody can open it without a pointer | The keyboard and a screen reader open it on the way | `e2e/about` |
| The words of the van on the about page lie over its lamps or over the arm | They stand on the free table before it, also while the camera comes | `e2e/about` |
| The scene of the about page covers a title or a button of the next part, and for the browser the text is still visible | Every text and button has its own colour in a picture of the screen, at each step down the page, in four sizes | `e2e/about` |
| The lit wood of the about page ends in a hard line, and the next part looks like another page | The dark comes over it row by row, wide and on a phone | `e2e/about` |
| The about page ends in an empty dark, or at a table that stands still | The last screen shows the table of the first one with its light on, and its machines work. Without WebGL it is the picture | `e2e/about` |
| The cards of the about page are bright gray boxes in a dark workshop, or their words touch the film below | They have warm evening light, and room under them | `e2e/about` |
| A demo changes, and its card on the about page still shows the old scene | Each picture knows its script | `unit/about` |
| On a phone the lines of a script on the about page are cut | Every line fits, also at 360 pixels | `e2e/about` |
| In the strong light of the about page red gets salmon, and orange pink | It stays orange | `e2e/about` |
| Without a graphics card the first pictures of the about page take seconds each, and the page hangs until the scene gives up | The scene starts without the blur, the mirror and the sharp shadows | `e2e/about`, on a machine without one |
| A still picture of the about page shows something else than its scene, and nobody with 3D sees it | The picture is like the scene that it stands for, wide and on a phone, and the first one is dark | `e2e/about` |
| The about page downloads the same machine for the table and again for its own part | Every file is asked for once, down to the end of the page | `e2e/about` |
| The about page makes the editor heavier | The editor asks for nothing of it | `e2e/about` |
| Everyone who opens the about page downloads the engine | It comes when the first number is near | `e2e/about` |
| The opening of the about page hides the title, takes long or flashes | The words and the button work from the first moment, the lamp is on in less than four seconds, and no picture is much brighter than the one before | `e2e/about` |
| Somebody opens the about page in its middle, and stands in the dark until the opening is over | The light is on and the camera is there at once | `e2e/about` |
| The camera of the about page takes the scroll away, or comes back to another place | The page scrolls as any other, and the way back ends where it began | `e2e/about` |
| A machine of the about page loses the numbers of the reader when the camera leaves it | It stands there as the reader left it | `e2e/about` |
| The machine that was in focus on the about page stays on the glass when the camera leaves it, and is there twice | It stays on the table, and the picture has it once | `e2e/about` |
| On a phone the words of the about page go over the machine | They go by under it | `e2e/about` |
| The small reader of the about page puts a part or a colour somewhere else than the file says | It reads every object as the loader of three.js does | `unit/about-files` |
| On a phone nobody can read that the demo in the film is scripted | The words stand under the film too | `e2e/about` |
| A browser without a graphics card does not say so, and the about page holds it for seconds, in which a click is lost | The page knows it by the name of the renderer, and is light from its first picture | `e2e/about` |
| A machine of the about page stands still for good, because a busy page heard at once that it left and came back, and believed the first | It believes the last | `e2e/about` |
| A film of the about page is downloaded by everyone, starts again after somebody stopped it, or moves for somebody who asked for less motion | It comes when it is in sight, stays stopped, and waits for its button | `e2e/about` |
| The commands for Rust stand behind a tab, and the search of the browser, or somebody without JavaScript, does not find them | The search opens the tab that has the words. Without JavaScript all of them are there | `e2e/ways` |
| The tabs with the commands need a pointer, or copy the commands of another tab | The arrows, Home and End go through them, and the button copies what is in sight | `e2e/ways` |
| The film of the terminal fills the screen on a computer, and nobody can read it on a phone | It stands with its commands, at most 480 pixels high, with commands in letters of at least 11 | `e2e/ways` |
| Beside the film, a short command breaks into two or four lines at 1280 | From 390 to 1440 pixels each short command has one line, an option stays with its value, and no letter is under the button | `e2e/ways` |
| The mark is missing, has another shape in one place, or comes with a frame that nobody wanted | The same knot stands beside the name in the editor and on the about page, with nothing behind it | `e2e/brand` |
| The icon of the tab disappears on a light or on a dark browser | The knot has its own dark ground, and its silver stands out from it at 16 pixels | `e2e/brand` |
| A phone, a messenger or a browser asks for an icon or a card that is not there, or that has another size than the page says | Every address in the page and in its manifest gives a picture of that size | `e2e/brand` |
| A page that was open since the mark changed, or a browser that remembers it, asks for the old icon | It gets the new one | `e2e/brand` |
| A slow computer leaves frames out of a video, or gives them another moment | Every frame has the place that its own second asks for, also with a processor six times as slow | `e2e/video` |
| The video has another length, size, rate or range of colours than the panel says, and other programs show it wrong | `ffprobe` reads what was chosen, and the colours are the ones of the view | `unit/video`, `e2e/video` |
| The outline, the handles, a hidden part or the lines of the floor are in a video | Only the scene is in it | `e2e/video` |
| The view shows another picture than the video gets | Both are drawn by the same code, and are the same at the same moment | `e2e/video` |
| The camera of the script is a thousand times too far away, on its side, or has another lens | It is where the script puts it, in every unit | `unit/video`, `e2e/video` |
| Someone looks through the camera of the script and does not see what the video will have, or part of the picture is out of a small window | The view shows the same picture as the video, whole, also on a phone | `e2e/video`, `e2e/camera` |
| The wheel of a mouse orbits, zooms a little of the time, or has steps of another size than in Blender | Every step zooms by 1.2, on a Mac, Windows and Linux, in Chrome, Safari and Firefox | `unit/wheel`, `e2e/wheel` |
| Two strong fingers on a trackpad start to orbit and then zoom, or their inertia does something else | One gesture does one thing, from the first touch to the end of its inertia | `unit/wheel`, `e2e/wheel` |
| The first event of a gesture is small, and is taken for the other device | What tells the two apart is not the size | `unit/wheel` |
| The page has a zoom of its own, or the screen has a scale, and the numbers of the wheel are others | The steps are the same | `unit/wheel` |
| A fine wheel sends an eighth of a step, and each zooms as a whole one, or none does | The parts add up to a step | `unit/wheel` |
| Someone goes from the mouse to the trackpad, and it still zooms | Each does its own thing at once | `unit/wheel` |
| A mouse and a trackpad send the same event | It goes on with what the hand was doing. Alone it is a step of a wheel | `unit/wheel` |
| A Mac turns the wheel on its side while Shift is down, and nothing zooms | It zooms | `unit/wheel` |
| Shift or Ctrl goes down in the inertia of a gesture, and the view jumps to another movement | The key counts from the next gesture | `unit/wheel` |
| A pinch right after two fingers that orbit goes on orbiting, or Safari zooms the page and not the scene | It zooms the scene | `unit/wheel`, `e2e/wheel`, `e2e/wheel-safari` |
| The pointer is over the ball or the arrow of a side, and the wheel does nothing or another thing | It does what it does beside them | `e2e/wheel` |
| The wheel turns while a hand drags a part, and the part jumps | The camera stands still until the hand lets go | `e2e/wheel` |
| The view goes with the camera of the script, and the person cannot get out, or jumps to another place | A click, a drag or two fingers give the view back from where the camera was | `e2e/camera`, `unit/camera` |
| The compass shows where the own view looks while the picture is that of the camera | It is not there until the person has the view back | `e2e/camera` |
| A script has no camera, or loses it, and the button is still there | The button and the picture of the camera go with it | `e2e/camera`, `unit/commands` |
| A camera is only in a comment, a text or a function that nothing calls, and the button does nothing. Or a text with `#` before it hides one that is there | The page reads past texts and comments, and what the engine does not have gives the view back | `unit/video`, `e2e/camera` |
| Someone goes on working, and the change is in the second half of the video | The video has the scene of the click | `e2e/video` |
| Someone cancels a video, and gets a file, or cannot make another one | There is no file, and the next one is whole | `e2e/video` |
| The browser cannot write H.264, and the person finds out at the end | The panel says so before anything starts | `e2e/video` |
| The encoder or the graphics card stops in the middle, and a broken file is saved | Nothing is saved, and the panel says so | `e2e/video` |
| A link to a scene, an invitation or a demo at alchemesh.dev, from before the editor had an address of its own, opens the presentation | It opens the same thing in the editor, also when it is pasted into a tab that shows the presentation | `e2e/addresses` |
| The code of an invitation goes to a server on the way to the editor, or the presentation shows for a moment first | No request has it, and nothing is painted before the editor | `e2e/addresses` |
| A copy on another computer sends people to alchemesh.dev, or shows the presentation in place of the editor | Only the two names are special. Everywhere else `/` is the editor and every link stays there | `e2e/addresses` |
| A search finds the editor with a scene of somebody, or the presentation under two addresses | The editor asks not to be listed, and the presentation names its one address | `e2e/addresses` |
| Someone with projects at alchemesh.dev finds the editor empty | Their projects, files, pictures and conversations are copied at the first visit, with what the last page could not write. The first ones stay | `e2e/addresses` |
| The key of the person goes along with the projects | It stays where it was, and the person connects again | `e2e/addresses` |
| The copy runs again, in two tabs, or after it stopped in the middle, and projects are there twice, without a file, or come back after a delete | Each one is there once and whole. One that was deleted stays deleted | `e2e/addresses` |
| The copy writes over a project that somebody changed at the new address | Both stay: the one from the old address comes as a copy | `e2e/addresses` |
| The old address does not answer, or this browser keeps nothing | The editor opens as fast as ever | `e2e/addresses` |
| Another site asks for the projects, or gives the editor projects of its own | It gets no answer, and what it says is not heard | `e2e/addresses` |
| Safari hides the projects from a frame, and nobody hears of it | The list has a link that brings them, until it was used or put away. Other browsers never show it | `e2e/addresses` |
| The browser blocks the window that would bring the projects | There is none to block: it is a link, and what it opens closes itself | `e2e/addresses` |
| Someone opens the presentation and thinks that the projects are gone | A line says that they are here, and opens them in the editor. It is not there for anybody else, and goes away once they are in the editor | `e2e/addresses` |
| The copy stops after some of the projects, because the presentation was closed or the place for files came late | It waits for the files. A new visit to the editor brings the others, or has the link again in Safari | `e2e/addresses-firefox`, `e2e/addresses-safari` |
| The editor opens to have the projects, draws its first scene before it hears them, and draws another one after | They come first, for up to 3 seconds, and it opens with one of them | No test: a time limit decides it |
| Fifteen people far away have as many triangles as one that fills the view, and a phone cannot turn the view | What is far is drawn with fewer triangles. The count, the clicks, a photo, a video and a file have all of them | `e2e/far` |
| A part jumps, changes its colour or its shadow, or opens a crack when the camera comes near | It has fewer triangles only while the difference is smaller than half a point of the screen. Its corners, the borders of its colours and its image stay | `unit/far`, `e2e/far` |
| Someone moves the camera a little to and fro at the distance of the change, and the part trembles | It comes back a little nearer than where it went | `unit/far` |
| Fewer triangles for someone who stands leave the skin when they walk or wave | They stay on the skin in every pose | `unit/far` |
| Someone who walks makes the view slow on a phone, because the page moves 40,000 points and sends them in each frame | The graphics card has the points once, and gets only the bones | `e2e/skin` |
| The graphics card puts the skin, the face or its light beside where the person is in the file | Every point is where the downloaded file has it, at any second and in any order | `unit/skin`, `unit/person` |
| A card has no room for the bones, or refuses the program that moves the skin, and people are gone | It gets the points of each frame, as before, and nobody sees a difference: with a shadow, an outline, in each look and far away | `unit/skin`, `e2e/skin` |
| A click goes to where the hand was before it went up | It finds the hand where it is drawn | `unit/skin`, `e2e/skin` |
| The box of someone who moves is of another moment, and the light, the camera or the outline miss them | It is that of all their points up to some millimetres, and exact at the start | `unit/skin` |
| The work for the far parts makes a number that somebody drags slower, or goes on for a part that is gone | It waits until the scene is still, and what is not in the scene any more is stopped. A shape is worked out once for all its copies | `unit/far` |
| The file for that work does not come, or it fails | Every part is drawn whole, and nobody reads an error | `unit/far`, `e2e/far` |
| Everyone downloads it, also for a scene that is small or near | Only a scene with something heavy and far away asks for it | `e2e/far` |

`node tests/about-speed.ts` measures the about page of the last build on a slow phone, and how smoothly its lamp follows the pointer.
`SLOW=6 npm run test:e2e` runs the tests in the browser as on a machine with a processor six times as slow.

The models are simulated in these tests.
A local HTTPS server stands in for `api.anthropic.com` and `openrouter.ai`, and sends the event stream in pieces, with delays.
Another one stands in for the store and the AI Gateway of the free trial.
The browser, the page, its security policy, the worker, the engine, the server of the shared scenes and its Redis are the real ones.
A small proxy stands between that server and its Redis when a test needs the way between them to fail.
On Vercel, a proxy that is not part of these tests carries the connections of the shared scenes.
