# ghost-typer

Prompt autocomplete for the chat input (`src/hooks/useAutocomplete.ts`), run in
the browser. `autocomplete.ts` and `tokenizer.ts` are vendored from
[tmickleydoyle/ghost-typer-web](https://huggingface.co/tmickleydoyle/ghost-typer-web)
(MIT) at revision `c90e10f72699f4ef53bdab55ecfd77dff4d1d6f2`; the model they
load is `public/ghost-typer/model.bin` (uint8, `GHST` v2) from the same revision.

Local changes: an explicit type on the `Ids` constructor in `autocomplete.ts`
(our TypeScript rejects the inferred union); its distribution cache holds 64
entries instead of 2,000 (each is ~247 KB, so 2,000 reached ~494 MB per tab);
and `tokenizer.ts` drops the Node-only `WordTokenizer` class, which the browser
runtime does not use.

To update, replace all three files from one revision: the runtime rejects a
`model.bin` of another format version.

`blocklist.ts` is ours, not vendored: `useAutocomplete` cuts each suggestion
before the first explicit or offensive word it lists, matched as a whole word
(so "cocktail" and "Scunthorpe" still show). The model's vocabulary comes from
prompts people typed into chatbots and includes a few such words.

## Training data and licenses

The model is MIT licensed, like the runtime. It is compiled, not trained, from
English prose typed by people, taken from the datasets below, plus about 1,100
everyday phrases written by an AI coding assistant (Claude). Details are in the
upstream model card and in
[`data/SOURCES.md`](https://huggingface.co/tmickleydoyle/ghost-typer/blob/3c53a76e8106a64223648d712b2a7257883dce93/data/SOURCES.md)
at `3c53a76`, the ghost-typer revision that compiled the vendored model.

| Dataset | What is used | License | Attribution |
|---|---|---|---|
| [allenai/WildChat-1M](https://huggingface.co/datasets/allenai/WildChat-1M) | English user turns from conversations about code | [ODC-BY 1.0](https://opendatacommons.org/licenses/by/1-0/) | Zhao et al., *WildChat: 1M ChatGPT Interaction Logs in the Wild*, ICLR 2024 |
| [OpenAssistant/oasst2](https://huggingface.co/datasets/OpenAssistant/oasst2) | English user and human-written assistant messages from conversations about code | [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0) | Köpf et al., *OpenAssistant Conversations: Democratizing Large Language Model Alignment*, 2023 |
| [google-research-datasets/mbpp](https://huggingface.co/datasets/google-research-datasets/mbpp) | Task descriptions | [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/) | Austin et al., *Program Synthesis with Large Language Models*, 2021 |
| [neulab/conala](https://huggingface.co/datasets/neulab/conala) | Curated intents | [MIT](https://opensource.org/licenses/MIT) | Yin et al., *Learning to Mine Aligned Code and Natural Language Pairs from Stack Overflow*, MSR 2018 |

`model.bin` holds only n-gram statistics (short word sequences and their
probabilities) and a vocabulary derived from this text, not the source
sentences.
