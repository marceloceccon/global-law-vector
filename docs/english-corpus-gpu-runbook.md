# English corpus on an ephemeral GPU

This file is the assignment for the agent that runs on the rented GPU machine. Read it
completely before changing anything. Then do the phases in order. The machine will be
destroyed. Anything that exists only on its disk is lost, so the private GitHub repository
is the only durable copy of the English texts and of the database.

The agent that reads this file writes and runs programs. It does not translate the statutes
itself, one file at a time, inside its own context. Translation is a batch job on the GPU
with the model named below.

## Why this run exists

`global-law` (https://github.com/lexifina/global-law) stores one markdown file per
provision, in the language of that corpus. `global-law-vector` embeds those files as they
are, with `Snowflake/snowflake-arctic-embed-m-v2.0`. There is no translation step. The
viewer then draws a UMAP of a country-balanced sample: 40,000 points out of 1,627,233
chunks in the ten-country index behind the current picture. The axes mean nothing. Local
neighbourhood is the only claim the layout can support, and on that index 84% of a point's
ten nearest neighbours in the layout are the same country.

Reviewing that picture against the pipeline:

- Russia sits far from Iceland, and the romance-language countries pile up together,
  because the embedded text is Russian, Icelandic, Spanish, Portuguese, and so on. Spanish
  provisions from Argentina and Spain land on each other, which is the control. The gap
  between islands is not a measurement of how different the laws are.
- UMAP was fit with 20 cosine neighbours. It keeps local neighbourhoods and throws global
  distance away. A wider camera move does not turn an island gap into a legal distance,
  and loading the other 1.6 million chunks would not pull Russia and Iceland together.
- Each country in the index is mostly one language, so "this sentence is Icelandic" and
  "this institution exists only in Iceland" point the same way. The embedder cannot
  separate them while the words stay in Icelandic.
- A different multilingual embedder would only soften those islands. Subtracting each
  country's mean and drawing the residual would hide the islands without making the
  vectors about the subject of the law.
- The viewer redraw that accompanies this plan changes the rendering only. It does not
  change the text, the model, the sample, or the claim. Dense regions where many hues
  overlap still wash toward white. Domain colours fall back to keyword centroids when the
  embeddings server is down. Neither is a classification of the law.

This run is the remediation for the language confound, and only for that. It keeps the
original markdown in `lexifina/global-law` untouched, writes an English mirror to a private
repository, embeds that English with the same model into a new pgvector schema, and pushes
a dump of that database to the same private repository. After a later UMAP on the new
index, two provisions can sit near each other because they say similar things, including
across countries. That is the result worth paying for. It is not yet a measure of legal
divergence.

What this plan does not fix, even if every phase succeeds:

- UMAP gaps will still not be a distance. Nearness will still be local.
- A rule that exists in only one country will still cluster with that country. Translation
  removes the language, not the one-country institution.
- `google/madlad400-3b-mt` is a general web translator. It will blur defined legal terms.
  The English files are input to the embedder. They are not a text to publish as the statute.
- The viewer will keep drawing a sample until someone rebuilds the projection. This run
  does not do that.
- The other jurisdictions in the 211-country tree stay out unless
  `GLV_TRANSLATE_ALL=1` was set before the agent started.

## Definition of done

All of the following are true, and each one has been pushed to the private repository:

1. Every law markdown file in the scope has an English file at the same relative path.
   Corpora whose manifest language is English were copied unchanged. Every other file was
   passed through `google/madlad400-3b-mt` into English.
2. `provenance/` records, for every file, the source sha256, the English sha256, and
   whether the file was translated or copied.
3. A local PostgreSQL database with pgvector holds schema `global_law_en`. Its chunks are
   the English texts, embedded with `Snowflake/snowflake-arctic-embed-m-v2.0` at 768
   dimensions as `halfvec`. `index_meta` records the translation model and the source
   commits.
4. `dump/` contains a zstd-compressed custom-format `pg_dump`, split into pieces under
   90 MiB, plus `SHA256SUMS` and restore steps that the agent has already followed once
   on a second database.
5. `qa/samples.md` holds the spot checks, and `run-log.md` holds file counts, measured
   rates, the GPU names, and the source commit.

When those objects are on `origin`, stop the containers and leave the pod. Do not start
the web viewer and do not compute a UMAP. The projection is a later step, on a machine
that has restored the dump.

## Premises

These choices are fixed. Do not swap in another model, another schema, a sample of the
files, or a public repository because it seems cleaner or faster.

1. **Upstream is read-only.** `lexifina/global-law` and `marceloceccon/global-law-vector`
   are never committed to, pushed to, or checked out onto. The English bytes are written
   only under the work directory and in the private repository.
2. **The private repository is private.** Create it with `gh repo create --private` if it
   does not exist. Never pass `--public`. Never flip its visibility. The English text is a
   machine translation of statutes, useful for vectors, and it is not a text to publish as
   the law.
3. **The token stays in the environment.** Read it, pass it to `gh` on stdin, and never
   write it into a file, a remote URL, a log, a commit, or a shell trace. Do not print it.
   Do not run with `set -x` around the auth commands.
4. **One embedding model.** The server that embeds must be
   `Snowflake/snowflake-arctic-embed-m-v2.0`, 768 dimensions. `glv` refuses to write if the
   server reports anything else. Do not point it at a smaller model to gain speed. Vectors
   from any other model, or from the existing native-language index, must not be inserted
   into `global_law_en`.
5. **One translation model.** `google/madlad400-3b-mt`, Apache-2.0, target tag `<2en>`.
   It covers the languages in this scope, including Icelandic and Maltese. Do not use
   `facebook/nllb-200` (CC-BY-NC, and its card is for research on single sentences, not
   legal documents). Do not use Hy-MT or Hunyuan-MT as the translator: their language list
   has no Icelandic and no Maltese, and those two are the islands this run exists to pull
   in. Do not translate with the orchestrating model.
6. **Same chunker as the tool.** Chunking and embedding go through `glv index` on the
   English tree. Do not write a second embedder, a second schema, or a one-off `INSERT`.
   The stored `chunk.text` is the English chunk. The string that is embedded is the one
   `embedding_input` already builds: the document title and heading path, a blank line,
   then the chunk text. Documents take no prefix. Queries, later, take `query: `.
7. **New schema.** `GLV_SCHEMA=global_law_en` and `GLV_VECTOR_TYPE=halfvec`. A restore can
   then sit beside a native-language index without mixing the rows. `halfvec` is 1.5 KB
   per chunk instead of 3 KB, which is what makes the dump fit a git push.
8. **Resume is file-grained and already pushed.** A preemption may kill the pod at any
   moment. Commit and push after every corpus, and also during a large corpus. A second
   run skips a file whose provenance row matches the current source sha256 and whose
   English file is present with that sha256.
9. **GitHub will reject the dump unless it is split.** A push that contains a file over
   100 MiB fails with `GH001`. A single push over 2 GB fails. The dump is split into 90 MiB
   pieces and pushed in batches under about 1.5 GB. Git LFS is not the plan: the free
   quota is small, and a missing LFS object means the dump is gone.
10. **The English is for the geometry.** MADLAD was trained on general web text. It will
    blur defined legal terms. The private README says the files are machine translations
    for embedding, and that the official wording is the file in `lexifina/global-law` at
    the commit recorded in `SOURCE.json`. Leave YAML front matter untranslated so
    identifiers, ELI, dates and citations stay byte-for-byte.
11. **No sampling.** `max_files_per_corpus` stays 0. A 40,000-point sample is how the
    viewer draws a picture. It is not a corpus. Translating a sample would not produce the
    database this run is for.

## Scope

Translate and index every law markdown file in these countries, at every level and corpus
the tree pins under them:

`argentina`, `brazil`, `canada`, `france`, `germany`, `iceland`, `malta`, `portugal`,
`russia`, `spain`, `switzerland`.

That is the union of two lists that this project has already used. `selection.toml` in
`global-law-vector` names ten countries and includes Switzerland. The index behind the
current viewer is the same list with Malta in place of Switzerland. This run takes both, so
the English index can be compared with either one. It does not take the other jurisdictions
in the 211-country tree.

The full tree is about 4.5 million files. Expanding to it is a different rental, a larger
disk budget, and a dump that may not push to GitHub. Do that only when the environment
variable `GLV_TRANSLATE_ALL` is already set to `1` before the agent starts. The agent does
not set that variable itself. With it unset, the country list above is the whole job.

Count the files with `glv select --show` after the source checkout and write the count into
`run-log.md`. Expect on the order of two million files, with France the largest single
country. The exact count comes from the checkout, not from this paragraph.

`glv` treats a file as law when its name ends in `.md` and is not one of `README.md`,
`REPRODUCE.md`, `SOURCES.md`, `CHANGELOG.md`, `LICENSE.md`, `MCP.md`, `LICENSE`. Match that
filter. Do not invent an extra skip for `judgments/` or `visualisations/`. If those
directories contain markdown inside a selected corpus, `glv` will index them, so they have
to be translated too.

## Models and how they run

### Translation

| | |
| --- | --- |
| Hub id | `google/madlad400-3b-mt` |
| Licence | Apache-2.0 |
| Shape | T5 encoder-decoder, about 3 billion parameters, vocabulary 256,000 |
| Weights on disk | about 12 GB in the Hub safetensors file |
| On the GPU | bfloat16, about 6 GB of weights |
| Context | `n_positions` is 512 and `relative_attention_max_distance` is 128. Source spans must stay at or under 120 SentencePiece tokens so the translation is not truncated or flattened. |
| Call shape | The target language is a prefix on the source text: `<2en> ` plus the span. There is no other instruction. The model is not a chat model. |

Load it once per GPU with Hugging Face `transformers`, `torch.bfloat16`, and greedy
decoding (`num_beams=1`). Greedy decoding is the choice because beam search would multiply
the rental for a gain the embedder will not keep. Do not quantize to 8-bit or 4-bit on a
48 GB card.

### Embedding

| | |
| --- | --- |
| Hub id | `Snowflake/snowflake-arctic-embed-m-v2.0` |
| Licence | Apache-2.0 |
| Width | 768 |
| Context | 8,192 tokens. The chunker targets 1,024. |
| Server | Hugging Face text-embeddings-inference, GPU image, local HTTP only |
| Document prefix | empty |
| Query prefix | `query: ` (not used while indexing) |

An L40S is compute capability 8.9, the same class as an RTX 4090. Use the TEI image
`ghcr.io/huggingface/text-embeddings-inference:89-latest`. If `nvidia-smi` reports a
different capability, use the matching TEI tag from upstream and write the tag in
`run-log.md`. Do not embed on the CPU. At about 1.5 chunks per second that would be weeks.

Translation and embedding share a GPU badly. Finish a translation shard, free the
translator, then start TEI. With two GPUs, both translate during the translation phase.
Only one runs TEI afterwards. Arctic-embed is a few hundred million parameters, and one
L40S is enough for it. A second TEI process is extra machinery for the short phase.

## Machine

Expect one or two NVIDIA L40S (48 GB). Accept any NVIDIA GPU with at least 24 GB. Stop if
every GPU has less than 24 GB, or if `nvidia-smi` shows no GPU. Do not fall back to CPU
for the full corpus.

| Resource | Requirement |
| --- | --- |
| GPU | one or two, at least 24 GB each. 48 GB is the expected size. |
| System RAM | 64 GB minimum, because the HNSW build and the dump both want several gigabytes. 128 GB is comfortable. |
| Free disk | 150 GB. Stop if less than 80 GB is free after the source checkout. |
| Software | Docker with GPU access, `gh`, `git`, `zstd`, Python 3.11 or newer, a PyTorch build whose CUDA major matches the driver. |

Check disk on the filesystem that will hold `$WORK`, not only on `/`. RunPod often puts the
large disk at `/workspace`.

```sh
export WORK="${WORK:-/workspace}"
[ -d "$WORK" ] && [ -w "$WORK" ] || export WORK="$HOME/work"
mkdir -p "$WORK"
df -h "$WORK"
nvidia-smi
```

Set these paths and keep them for the whole run:

| Path | Role |
| --- | --- |
| `$WORK/src/global-law` | Read-only checkout of the source tree. |
| `$WORK/global-law-vector` | Checkout of the indexer. |
| `$WORK/en` | Working clone of the private repository. |
| `$WORK/index-tree` | Overlay or copy of the source tree whose markdown has been replaced by the English files. This is `GLOBAL_LAW_PATH`. |
| `$WORK/hf-cache` | `HF_HOME`. Weights stay here and are never committed. |
| `$WORK/state` | SQLite progress database used while translating. Not committed. The committed provenance files are the durable record. |

## Environment

Required. If one is missing, print its name and exit. Do not invent a repository name.

| Variable | Meaning |
| --- | --- |
| `GH_TOKEN`, else `GITHUB_TOKEN`, else `GITHUB_PAT` | GitHub personal access token with `repo` scope. The first of these that is non-empty wins. |
| `GLV_PRIVATE_REPO` | `owner/name` of the private repository. It may already exist. |

Optional:

| Variable | Default | Meaning |
| --- | --- | --- |
| `WORK` | `/workspace` if writable, else `$HOME/work` | Disk root for the run. |
| `GLV_TRANSLATE_ALL` | unset | When exactly `1`, scope is every corpus in the tree. Otherwise the country list in this file. |

`DATABASE_URL`, `TEI_URL` and the `GLV_*` variables are set by this run in the indexer's
`.env`. They are local and contain no secret beyond the local database password
`utility`, which is the project's own default for a database that never leaves the pod
except as a dump of the law vectors.

### Authenticate without saving the token

```sh
umask 077
TOKEN_VAR=GH_TOKEN
[ -n "${GH_TOKEN:-}" ] || TOKEN_VAR=GITHUB_TOKEN
[ -n "${!TOKEN_VAR:-}" ] || TOKEN_VAR=GITHUB_PAT
if [ -z "${!TOKEN_VAR:-}" ]; then
  echo "missing GitHub token (GH_TOKEN, GITHUB_TOKEN, or GITHUB_PAT)" >&2
  exit 1
fi
printf '%s' "${!TOKEN_VAR}" | gh auth login --with-token
gh auth status
```

Confirm `gh auth status` shows the account that owns `GLV_PRIVATE_REPO`. The remote URL
used later is `https://github.com/${GLV_PRIVATE_REPO}.git` with no token in it. `gh` as a
credential helper is enough:

```sh
gh auth setup-git
```

If `gh` is not installed, install it from GitHub's official package path. Do not curl a
random install script.

## Private repository layout

```
README.md                 what this repository is, and that the text is not official law
SOURCE.json               source root commit, per-corpus commits, models, scope, date
selection.toml            the countries actually indexed
qa/samples.md             translations judged before the full run
provenance/<country>.tsv  path, source_sha256, english_sha256, mode, spans
text/<relative path>      English markdown, same path as in global-law
dump/README.md            how to reassemble and restore
dump/SHA256SUMS
dump/global_law_en.dump.zst.000
dump/global_law_en.dump.zst.001
...
tools/translate.py        the batch translator, committed before the long run
tools/pack_dump.sh
run-log.md                counts, rates, GPUs, image tags, anything that failed open
```

`text/germany/bund/acts/.../0001.md` is the English of
`germany/bund/acts/.../0001.md` in `lexifina/global-law`.

`mode` is one of `identity` (already English, bytes copied), `translated`, or
`passthrough` (a span left in the source language after a retry, which is a defect, not a
normal result).

Branch is `main`. Commit identity, set only in this clone, not with `--global`:

```sh
git config user.name "glv-english-index"
git config user.email "glv-english-index@localhost"
```

## Phases

### 1. Preflight

Record in `run-log.md`: date, `nvidia-smi` names and memory, `df -h "$WORK"`, number of
GPUs, Python version, and the TEI image tag you will use.

Install the Python side into a venv at `$WORK/venv`: `torch` (CUDA build matching the
driver), `transformers`, `sentencepiece`, `accelerate`, `safetensors`. Verify:

```python
import torch
assert torch.cuda.is_available()
print(torch.cuda.get_device_name(0), torch.cuda.get_device_properties(0).total_memory)
```

Clone the indexer and the source. Shallow clones are enough. `git ls-tree` on the root
still returns the submodule commits, and `git submodule update --depth 1` fetches those
pinned commits.

```sh
git clone --depth 1 https://github.com/marceloceccon/global-law-vector.git \
  "$WORK/global-law-vector"
git clone --depth 1 https://github.com/lexifina/global-law.git "$WORK/src/global-law"
cd "$WORK/src/global-law"
git submodule update --init --depth 1 -- $(
  git config -f .gitmodules --get-regexp '^submodule\..*\.path$' \
    | awk '{print $2}' \
    | grep -E '^(argentina|brazil|canada|france|germany|iceland|malta|portugal|russia|spain|switzerland)/'
)
```

When `GLV_TRANSLATE_ALL` is exactly `1`, drop the `grep` and initialize every submodule.
That needs a much larger disk. Check free space again afterwards.

Write down the root commit (`git -C "$WORK/src/global-law" rev-parse HEAD`) and, from
`git ls-tree HEAD`, the commit of every selected submodule. Those values go into
`SOURCE.json` and later into `corpus.commit_sha` if the indexer did not already store
them. Do not `git checkout`, `git commit`, or `git push` anywhere under
`$WORK/src/global-law`.

Install the indexer:

```sh
cd "$WORK/global-law-vector"
"$WORK/venv/bin/pip" install -e '.[tokenizer]'
```

### 2. Open the private repository and push an empty history

```sh
if gh repo view "$GLV_PRIVATE_REPO" >/dev/null 2>&1; then
  gh repo clone "$GLV_PRIVATE_REPO" "$WORK/en"
else
  mkdir -p "$WORK/en"
  git -C "$WORK/en" init -b main
  gh repo create "$GLV_PRIVATE_REPO" --private --source "$WORK/en" --remote origin
fi
```

If `gh repo view` says the repository exists and is public, stop. Do not push, and do not
change its visibility.

Write `README.md` and `SOURCE.json`, commit, and push. The README states:

- the files under `text/` are machine translations into English, produced to embed the law
  in one language
- they are not an official translation and not a statement of the law
- the source is `https://github.com/lexifina/global-law` at the commit in `SOURCE.json`
- the translator is `google/madlad400-3b-mt` and the embedder is
  `Snowflake/snowflake-arctic-embed-m-v2.0`
- the database dump under `dump/` is schema `global_law_en`

A successful push here is the proof that the token works, before any GPU time is spent.
If the push fails, stop and report the error without the remote URL if that URL was built
with a token in it. Rebuild the remote without a token rather than retrying the same
command.

### 3. Quality gate, before the full corpus

Pick one short provision, under about 80 tokens, from each of these languages present in
the scope: Spanish, Portuguese, French, German, Icelandic, Russian, and Maltese or English
from Malta, plus one Italian or French file from Switzerland if the manifest language
differs from Germany and France. Record the paths.

Translate them with the same function the batch job will use, spans included, even though
these files are short. Write source and output to `qa/samples.md`. Read the output.

Stop the run, and do not start the full corpus, if any non-English sample:

- comes back empty, or still prefixed with `<2en>`
- is still in the source language (for Russian, a large share of the letters still
  Cyrillic; for the others, the output is not English)
- has lost the article number or turned the provision into a summary or a refusal

Fix the span splitter or the generation limit and repeat the gate. Do not "fix" a bad
sample by translating it by hand. The hand translation would not be what the batch job
produces.

Commit and push `qa/samples.md` with a one-line judgment in `run-log.md`.

### 4. Translate, corpus by corpus, and keep pushing

Commit `tools/translate.py` before the first full corpus, so a restarted agent runs the
same code. The script's contract:

**Input.** A list of source files under `$WORK/src/global-law`, restricted to `glv`'s law
filenames. The corpus language comes from `manifest.json` (`language` on the corpus). When
the manifest has no language, read thirty files spread through the corpus and decide. Log
the decision.

**Identity path.** When the corpus language is English (`en`, `eng`, `en-gb`, `en-us`, or a
value that starts with `en`), copy the bytes unchanged, `mode=identity`. Canada is this
case. Malta may be this case. Trust the manifest per corpus, not the country name. A
corpus that is mixed is not an identity corpus: translate file by file, and copy a file
unchanged only when a quick check shows it is already English (English function words
present, and no Cyrillic or other non-Latin script that the corpus uses for its own
language). When that check is uncertain, translate. An English file sent through `<2en>`
usually comes back as English, which is acceptable.

**Front matter.** If the file begins with a line `---`, copy every byte through the next
line that is exactly `---` unchanged. Translate only the body.

**Spans.** Tokenize the body with this model's tokenizer.

- Split the body into blocks on blank lines. Keep a heading line (`#` through `######`)
  attached to the following block when the pair still fits in one span.
- A block of 120 tokens or fewer is one span.
- A longer block is split on sentence ends (`(?<=[.;:!?])\s+`, and the same for `。！？；`),
  then packed into spans of at most 120 tokens.
- A single sentence that is still longer is split on semicolons, then on words, until every
  span is at most 120 tokens.
- The 120-token budget includes the `<2en> ` prefix, so the text itself is a little
  shorter. Measure it; do not guess.

**Generation.** Batch spans across files. Start at batch size 32 on a 48 GB GPU and 16 on
a 24 GB GPU. On an out-of-memory error, halve the batch and retry that batch. Decode with
`max_new_tokens` set to `min(256, source_tokens * 2 + 8)`. Rejoin the span outputs with the
same whitespace that separated them.

**Retry.** If a span's output is empty, or the decoder stopped because it hit
`max_new_tokens`, split that span in half and translate the halves once. If a Russian span
comes back with more than about 30 percent of its letters still Cyrillic, do the same
halving retry. If the retry still fails, mark the file `passthrough` only for that span,
keep the source span's text there, and increment a counter.

**Stop a corpus** when passthrough spans exceed 2 percent of its spans. Push what is
already committed, write the rate in `run-log.md`, and stop the whole run. A corpus that
is mostly still in its own language would rebuild the islands this job is paying to
remove. Do not embed it.

**Progress.** `$WORK/state/progress.sqlite` is the lock between workers. The durable copy
is `provenance/<country>.tsv`, appended and committed. Columns, tab-separated, no header
ambiguity (write a header line):

```
path	source_sha256	english_sha256	mode	spans	passthrough_spans
```

`path` is relative to the global-law root, forward slashes. Hashes are sha256 of the raw
file bytes. Skip a file on resume when the source hash still matches and
`text/<path>` exists with the recorded English hash.

**Two GPUs.** Shard by `sha256(path) % N`, one process per GPU, `CUDA_VISIBLE_DEVICES`
set so each process sees a single device. Do not use `device_map="auto"` to spread one
copy of MADLAD across both cards. Both processes write files and SQLite rows. Only the
parent process runs `git add`, `git commit`, and `git push`.

**Push cadence.** After each corpus, commit its `text/` files and its provenance TSV and
push. Inside a corpus, do the same every 2,000 files or 30 minutes, whichever comes first.
Keep each push under about 1.5 GB (`git count-objects -vH` and the size of the files
staged). France will need many commits. A commit message names the country and the file
range, for example `france: files 12000-14000`.

**What a commit must not contain.** The source checkout, `.git` of upstream, model
weights, the HF cache, the SQLite file, `.env`, anything under `$WORK/index-tree`, and the
PostgreSQL data directory.

### 5. Build the tree `glv` reads

`glv` discovers corpora from the gitlinks in the source checkout (`git ls-tree`) and then
reads file bytes from the working tree. The English bytes have to appear at those paths
without a commit in the source repository.

Prefer an overlay mount, which needs root and does not copy the tree:

```sh
mkdir -p "$WORK/overlay/upper" "$WORK/overlay/work" "$WORK/index-tree"
mount -t overlay overlay \
  -o lowerdir="$WORK/src/global-law",upperdir="$WORK/overlay/upper",workdir="$WORK/overlay/work" \
  "$WORK/index-tree"
```

Copy each finished English file from `$WORK/en/text/<path>` onto
`$WORK/index-tree/<path>`, replacing the working-tree file. Because the copy is a new file
on the upper layer, the lower source file stays as it was. If `mount` fails, copy the
source tree with `cp -a` to `$WORK/index-tree` and replace markdown by writing a new file
and renaming it over the destination, so a hard-linked copy cannot modify `$WORK/src`.

Check one Icelandic file and one Russian file in the index tree: the bytes match
`text/<path>`, and `git -C "$WORK/src/global-law" status` is clean.

Write `selection.toml` in the indexer checkout (this file is local; the same bytes also go
into the private repo):

```toml
[include]
all = false
countries = ["argentina", "brazil", "canada", "france", "germany", "iceland", "malta", "portugal", "russia", "spain", "switzerland"]
corpora = []

[exclude]
countries = []
corpora = []

[limits]
max_files_per_corpus = 0
```

Point the indexer at the overlay. Create `$WORK/global-law-vector/.env` with mode `0600`:

```sh
GLOBAL_LAW_PATH=$WORK/index-tree
DATABASE_URL=postgresql://utility:utility@127.0.0.1:5432/utility
GLV_SCHEMA=global_law_en
TEI_URL=http://127.0.0.1:8080
GLV_MODEL=Snowflake/snowflake-arctic-embed-m-v2.0
GLV_DIMS=768
GLV_VECTOR_TYPE=halfvec
GLV_CHUNK_TOKENS=1024
GLV_DOCUMENT_PREFIX=
GLV_BATCH_SIZE=64
GLV_WORKERS=8
GLV_TEI_TIMEOUT=120
```

`GLV_BATCH_SIZE=64` is safe against TEI's client limit only after the container is started
with `MAX_CLIENT_BATCH_SIZE=64`. Keep the two equal.

### 6. PostgreSQL with pgvector

Run it on the pod, bound to localhost. The database holds only this index.

```sh
docker run -d --name glv-pgvector \
  --shm-size=8g \
  -p 127.0.0.1:5432:5432 \
  -e POSTGRES_USER=utility \
  -e POSTGRES_PASSWORD=utility \
  -e POSTGRES_DB=utility \
  -v "$WORK/pgdata:/var/lib/postgresql/data" \
  pgvector/pgvector:pg16 \
  -c shared_buffers=4GB \
  -c maintenance_work_mem=8GB \
  -c max_wal_size=8GB \
  -c checkpoint_timeout=30min
```

If the machine has less than 64 GB of RAM, lower `shared_buffers` to 1GB and
`maintenance_work_mem` to 2GB. Wait until `pg_isready -h 127.0.0.1 -U utility` succeeds.

The volume `$WORK/pgdata` is scratch. It is not committed. The dump is the copy that
survives.

### 7. Embed

Stop the translator processes and confirm the GPU memory is free (`nvidia-smi`) before
starting TEI. Then, on one GPU:

```sh
docker run -d --name glv-embeddings --gpus device=0 \
  -p 127.0.0.1:8080:80 \
  -v "$WORK/hf-cache:/data" \
  -e HUGGINGFACE_HUB_CACHE=/data \
  -e MODEL_ID=Snowflake/snowflake-arctic-embed-m-v2.0 \
  -e DTYPE=float16 \
  -e MAX_CLIENT_BATCH_SIZE=64 \
  -e MAX_BATCH_TOKENS=65536 \
  -e MAX_CONCURRENT_REQUESTS=512 \
  ghcr.io/huggingface/text-embeddings-inference:89-latest
```

Wait until `curl -sf http://127.0.0.1:8080/health` returns, then:

```sh
cd "$WORK/global-law-vector"
glv check
glv select --show
glv index --dry-run
glv index
```

`glv check` must report `Snowflake/snowflake-arctic-embed-m-v2.0` and 768 dimensions. If it
reports another model, stop. `glv index` is resumable: a second run over unchanged English
files writes nothing. If the pod dies during embedding, restore the private repo (the
English files are already there), rebuild the overlay, start the same database volume, and
run `glv index` again.

Write the measured chunks per second into `run-log.md` after the first corpus finishes.
Planning rates, not promises: translation on one L40S is on the order of a day or two for
this scope, and less with two GPUs; embedding on one local L40S is the short phase, hours
rather than days, because the text never crosses a network. Use the measured rate. Do not
shrink the scope to make the rental shorter.

Let `glv index` build the HNSW index (`chunk_embedding_hnsw` on `halfvec_cosine_ops`). The
container's `--shm-size=8g` is there so the parallel build can allocate its graph. If the
build fails with `could not resize shared memory segment`, `glv` retries it without
parallel workers. If that retry is killed for lack of RAM, the vectors are already
committed. Dump anyway, set index meta `hnsw` to `absent`, and write in `dump/README.md`
that the restoring machine must run:

```sql
SET maintenance_work_mem = '8GB';
CREATE INDEX IF NOT EXISTS chunk_embedding_hnsw
  ON global_law_en.chunk USING hnsw (embedding halfvec_cosine_ops)
  WITH (m = 16, ef_construction = 64);
```

When the build succeeds, set `hnsw` to `present`.

### 8. Stamp the index, then search it once

`glv` records model, dimensions, vector type, chunker version, chunk size and document
prefix in `index_meta`, and refuses a later write that disagrees. Add the translation
facts with extra keys, which `glv` does not compare:

```sql
INSERT INTO global_law_en.index_meta (key, value) VALUES
  ('text_language', 'en'),
  ('translation_model', 'google/madlad400-3b-mt'),
  ('translation_target_tag', '<2en>'),
  ('source_repo', 'https://github.com/lexifina/global-law'),
  ('source_root_commit', '<the commit recorded in SOURCE.json>'),
  ('private_repo', '<owner/name only, no token>'),
  ('hnsw', 'present')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
```

Run three searches through `glv search` and paste the top three paths of each into
`run-log.md`:

- an English question about tax, with no country filter
- the same question restricted to `--country russia`
- an English question about elections restricted to `--country iceland`

The expectation to record, not a number to force: Russian and Icelandic hits should be
English text, and a query should be able to return more than one country. If the Russian
hits are still Cyrillic, the overlay was pointing at the source files. Stop, do not dump
that database as the result, and fix the overlay.

### 9. Dump, split, push

Dump the whole `utility` database so `CREATE EXTENSION vector` is part of the archive.
The database contains only this index.

```sh
mkdir -p "$WORK/dump-build"
docker exec -e PGPASSWORD=utility glv-pgvector \
  pg_dump -U utility -d utility -Fc -Z 6 -f /tmp/global_law_en.dump
docker cp glv-pgvector:/tmp/global_law_en.dump "$WORK/dump-build/global_law_en.dump"
docker exec glv-pgvector rm -f /tmp/global_law_en.dump
zstd -19 -T0 "$WORK/dump-build/global_law_en.dump" \
  -o "$WORK/dump-build/global_law_en.dump.zst"
split -b 90M -d -a 3 \
  "$WORK/dump-build/global_law_en.dump.zst" \
  "$WORK/en/dump/global_law_en.dump.zst."
( cd "$WORK/en/dump" && sha256sum global_law_en.dump.zst.* > SHA256SUMS )
```

`dump/README.md` gives the restore, with the real part count filled in:

```sh
cd dump
sha256sum -c SHA256SUMS
cat global_law_en.dump.zst.* | zstd -d > /tmp/global_law_en.dump
# On a machine that already runs pgvector/pgvector:pg16 and has a role that may create a database:
createdb global_law_en_restored
pg_restore --no-owner --no-acl -d global_law_en_restored /tmp/global_law_en.dump
```

The archive is of database `utility`. `pg_restore` into an empty database is correct.
After restore, the schema is still named `global_law_en`.

Commit the pieces in groups that stay under 1.5 GB per push. A 90 MiB piece is under
GitHub's 100 MiB hard limit and over the 50 MiB warning, which GitHub allows. Do not
amend the commits to squeeze them, and do not enable Git LFS for these pieces.

Delete `$WORK/dump-build` after the push succeeds, to free disk for the restore test.
The pieces in `$WORK/en/dump` are the copies that matter.

### 10. Prove the dump, on this pod, before you trust it

Start a second, empty Postgres container on port 5433 with the same image. Reassemble from
the files in the private clone, not from `$WORK/dump-build`. Restore into an empty
database. Then check all of these:

- `sha256sum -c` passes
- `SELECT count(*) FROM global_law_en.chunk` equals the count in the original database
- `SELECT value FROM global_law_en.index_meta WHERE key = 'model'` is
  `Snowflake/snowflake-arctic-embed-m-v2.0`
- `SELECT value FROM global_law_en.index_meta WHERE key = 'translation_model'` is
  `google/madlad400-3b-mt`
- `SELECT value FROM global_law_en.index_meta WHERE key = 'text_language'` is `en`
- one chunk joined to its document for Iceland and one for Russia have English `text`
- if `hnsw` is `present`, `pg_indexes` contains `chunk_embedding_hnsw`

Write the two counts into `run-log.md`. Push `run-log.md`. If any check fails, fix the
dump and push a new set of pieces. Do not delete the failed pieces from history with a
force-push. Add a fixed dump under a new directory name `dump-2/` and say so in the README,
or replace the bad pieces in a new commit only if they were never pushed. Once a bad piece
has been pushed, a new directory name is the way to correct it.

### 11. Release

`git status` in `$WORK/en` is clean, and `git rev-parse HEAD` equals `git rev-parse
@{u}`. Then stop `glv-embeddings` and both Postgres containers. Do not delete the private
repository. Do not push anything to `lexifina/global-law` or
`marceloceccon/global-law-vector`.

The pod can be terminated after that. The next machine clones the private repository,
follows `dump/README.md`, and has the index without a GPU.

## Resume

On a new pod, or after a preemption:

1. Authenticate the same way. Clone the private repository. It is the checkpoint.
2. Clone the source tree again, at the commit written in `SOURCE.json`. If that commit is
   no longer the default branch tip, fetch it by sha. Do not silently index a newer tree
   against provenance from an older one. If the pinned tip has moved and `SOURCE.json`
   recorded a commit you cannot check out, stop and report it.
3. Translation: run the same `tools/translate.py`. It skips files whose provenance matches.
4. Embedding: start Postgres on the same data volume if the volume survived. If it did
   not, you have two choices, in this order. Restore the latest pushed dump into a fresh
   volume and then run `glv index`, which adds only files that are missing. Or, when no
   dump has been pushed yet, run `glv index` from an empty database. Both are safe.
   Restoring a partial dump that was never pushed is not possible, which is why the dump
   phase pushes before the pod is released, and why translation pushes continuously from
   the start.
5. Do not bump `GLV_CHUNK_TOKENS`, the model, the vector type, or the schema on resume.
   `glv` will refuse the write, correctly.

## Stop conditions

Stop without improvising when any of these happen:

- The token, `GLV_PRIVATE_REPO`, the GPU, or the disk budget is missing.
- The private repository exists and is public.
- A push is rejected for file size. Split smaller and push the new commits. If a too-large
  file was already committed locally, rewrite only the unpushed commits. Never
  `--force` over commits that are already on `origin`.
- The quality gate fails, or a corpus exceeds the passthrough limit.
- `glv check` reports an embedding model other than
  `Snowflake/snowflake-arctic-embed-m-v2.0`.
- The Russian or Icelandic search hits are still in the source language.
- A command would write to `lexifina/global-law` or to `marceloceccon/global-law-vector`.

On a stop, push the private repository if it has commits that are not on `origin`, write
the reason at the top of `run-log.md`, and leave the partial result in place. A partial
English tree that has been pushed is progress. A partial tree that exists only on the pod
is not.

## Out of scope

- The 3-D viewer, `glv project`, and any UMAP. Those run later, against a restored
  database, and they read a projection file rather than this dump alone.
- Editing the native-language index that already exists.
- Translating YAML front matter, or translating with any model other than
  `google/madlad400-3b-mt`.
- Publishing the private repository, opening a pull request, or sending the dump anywhere
  except `origin` of `GLV_PRIVATE_REPO`.
- Re-chunking by hand or storing the vectors in a new table layout. The schema in
  `src/global_law_vector/sql/001_schema.sql` is the schema, created by `glv index` under
  the name `global_law_en`.
