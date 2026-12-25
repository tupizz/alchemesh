# How to review a change

Use this page on your own diff before you open a pull request, and on someone else's before you approve it.
Each question comes from a weakness that we found in our own code.

1. Stop here first. Run the change and try to break it for a few minutes. A list narrows what you look for, and it does not replace this.
2. Then answer the first block, and the blocks that match what the diff touches. Skip a question that does not fit.
3. Answer with a line of the diff, a test or a run. "I think so" is not an answer.
4. Fix what you can. Put the rest in the pull request, under "Not verified".

## Every diff

- Does the pull request do one thing that can be judged and reverted alone?
- Which test failed before the change? Does its expected value come from outside the code under test?
- Does it refuse, rename or reinterpret something that worked yesterday: a script, a saved file, a setting?
- Does it write a list, a limit or a text that already has a home?
- If it stops in the middle, by an error, a crash or a person, is everything as it was before?
- Does it remember a position, a count or a state that other code can change before it is used again? Read what runs in between.
- When it recognises something by a sign, such as a name, a mark or the order of the lines, which real case does it get wrong?
- When it says "done", "gone" or "nothing to do", what did it really compare? Look for a state where the sentence appears and is false.
- Follow each new error message and each new line of documentation word for word. Does it run, and does it give what the person wanted?

## It changes the engine or the language

- Put it in every form of the language: a variable, a list, a macro, a loop, `op(x)` as well as `x | op()`, and beside an `include` in the same expression. What does each one do?
- Give it the most likely wrong value, such as degrees for radians or millimetres for metres. Does it refuse, warn or stay silent? Silence needs a reason.
- Does it count against the work budget, also when a script repeats it thousands of times?
- Which fact holds for every input? Does a test with random inputs check that fact and print its seed?
- If you say "faster" or "no slower", where are both numbers, from the same machine and the same script?
- If a crate inside the WebAssembly module changed, is `wasm/alchemesh.wasm` rebuilt in the same pull request?

## It changes what a model reads

This covers prompts, tool descriptions, `lint` findings and errors.

- Does the text promise something that the code does not do? Run every name and every call that it mentions.
- Do two texts ask for opposite things?
- How many findings does `lint` give on a good scene? It should be none.
- Which requests did a model run before and after the change? The author puts the results in the pull request, and one run of each proves little.
- If an answer of the engine changed, how long is it for a scene with 300 parts, and does it say what is different?

## It calls something over a network

- What is the time limit, and what does the person read when it runs out?
- If the same request arrives twice, what is different at the end? Our own page repeats requests too: a retry, a restart in the middle, "Try again", a second tab.
- Does every way out give back the lock and the count, also when the next call fails? If the person got nothing, what did they still pay?
- If the program stops right after this line, what is lost, and who still has a copy?
- What reaches the log? It should name the service that failed and hold nothing that a person wrote.

## It keeps something

This covers a room, a cache, a counter or a history.

- What makes the copy wrong, and which line removes it then?
- What is its limit in bytes, and what happens at the limit?
- If we go back to the version before, can that one read what this one saved?
- If it expires, does somebody lose the only copy? Were they told before?
- Is the time in UTC? Does a test set the clock and cross the end of a day or a month?

## It changes the page

- If one service is down, does the page lose one thing or stop?
- What happens when a second person, or the model, changes the same line, at the same moment or a minute later? Try every tool of the page: typing, a field, dragging, a colour.
- If it takes back or replaces something by itself, what is the most valuable thing that it can remove by mistake? Does the undo of the editor bring it back?
- Does "Try again" go on with the work, or does it start again on top of it?
- Is each sentence true for everyone who can read it, also for two people behind one address?
- If you take the explaining text away, is the screen still clear?

## When a fault gets through

Fix it with a test that fails first, as [How to write tests](write-tests.md) explains.
If no question here would have found it, add or sharpen one in the same pull request.
If a question has found nothing for a long time, propose to remove it, so that this page stays short.
