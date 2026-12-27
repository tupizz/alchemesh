# The body of a person

`person.bin` has the body that a scene gets when it asks for a person.
It is made from **GNM Body v4** by Google, © Google LLC, under the [Apache License 2.0](LICENSE).
The model and its code are at <https://github.com/google/GNM>.
Google adapted the tongue from work by Salvador Medina, under the MIT License, which is at the end of the same file.
Google did not make or endorse this file.

## What we changed

- The left and the right half are mirror images now. That moves the drawn body by 1 mm on average and by 4 mm at most.
- The clear front of the eyes is not in it.
- A vertex follows four joints at most. In Google's file 1.5% of them follow five or six.
- Numbers are rounded: the drawn body to 0.05 mm, expressions to 0.1 mm, weights to 1/255.
- Of 352 directions of the body and 383 of the face, it has one direction for the height and 18 named expressions.
- Each face has a region, such as `top` or `trousers`, for the colours of a mannequin.

## Make it again

```bash
uv run scripts/person_pack.py
```

The script downloads two files of Google (77 MB), checks their SHA-256 and writes the same bytes every time.
`scripts/person_reference.py` then asks Google's own code where the packed body goes in seven poses.
The tests of `crates/alchemesh-person` compare our answers with those.

## What it cannot be

Google made the model from scans of adults, most of them in North America and Europe, and they gave their consent.
It does not show how people everywhere look, and it is nobody in particular.
A person here is 1.45 to 2.05 m tall.
