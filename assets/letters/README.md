# Letters

`round.ttf` and `plain.ttf` are the letters of `text3d("Ana", 20, 3, font="round")` and `font="plain"`.

| File | Typeface | Copyright | License |
| --- | --- | --- | --- |
| `round.ttf` | Fredoka, weight 600 | 2016 The Fredoka Project Authors, <https://github.com/hafontia/Fredoka-One> | [SIL Open Font License 1.1](round-OFL.txt) |
| `plain.ttf` | Figtree, weight 700 | 2022 The Figtree Project Authors, <https://github.com/erikdkennedy/figtree> | [SIL Open Font License 1.1](plain-OFL.txt) |

The authors of the typefaces did not make or endorse these files.

## What we changed

- Each file has one weight of the variable font, with the overlaps of each letter joined.
- It has the Latin letters with their accents, the digits and the usual signs. `round.ttf` has no Ş, Ğ, İ, Ő or Č, because Fredoka has none.
- The tables for hints, ligatures and kerning are not in it, because the engine does not read them.

## Make them again

The variable fonts are `ofl/fredoka/Fredoka[wdth,wght].ttf` and `ofl/figtree/Figtree[wght].ttf` of <https://github.com/google/fonts>.
Their SHA-256 are `2ba02e68b152868aef9ba28e24b3648c7d457fe6f25c761f2c2c53fb61a73fc8` and `26ad3db9b31ff7dde67a91ff515d022d2f495cd506590699cf264f0bfe6fb714`.

```bash
run="uv run --no-project --with fonttools --with skia-pathops fonttools"
signs="U+0020-007E,U+00A0-00FF,U+0100-017F,U+0218-021B,U+1E9E,U+2013,U+2014,U+2018-201A,U+201C-201E,U+2022,U+2026,U+20AC,U+2122"
$run varLib.instancer "Fredoka[wdth,wght].ttf" wght=600 wdth=100 --remove-overlaps -o one-round.ttf
$run varLib.instancer "Figtree[wght].ttf" wght=700 --remove-overlaps -o one-plain.ttf
for name in round plain; do
  $run subset "one-$name.ttf" --unicodes="$signs" --layout-features='' --no-hinting \
    --drop-tables+=GSUB,GPOS,GDEF,STAT,gasp,DSIG --name-IDs='0,1,2,3,4,5,6,13,14' --notdef-outline --output-file="$name.ttf"
done
```
