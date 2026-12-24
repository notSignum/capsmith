<script lang="ts">
  import { store } from '$lib/store.svelte';
  import Modal from './Modal.svelte';

  let find = $state('');
  let replace = $state('');
  let caseSensitive = $state(false);
  let wholeWord = $state(true);
  let msg = $state('');

  const matches = $derived.by(() => {
    if (!find) return 0;
    const esc = find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(wholeWord ? `^${esc}$` : esc, caseSensitive ? '' : 'i');
    return store.words.filter((w) => re.test(wholeWord ? w.text.replace(/[.,!?;:"“”„«»]+$/g, '').replace(/^["“„«»]+/, '') : w.text)).length;
  });

  function go() {
    // whole-word matching ignores surrounding punctuation by matching on the bare word
    let n = 0;
    if (wholeWord) {
      const esc = find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      n = store.findReplace(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, replace, { caseSensitive, wholeWord: false, regex: true });
    } else n = store.findReplace(find, replace, { caseSensitive, wholeWord: false });
    msg = n ? `Replaced in ${n} word${n > 1 ? 's' : ''}.` : 'No matches.';
  }
</script>

<Modal title="Find & replace" width={440}>
  <div class="col">
    <!-- svelte-ignore a11y_autofocus -->
    <input class="input" placeholder="Find" bind:value={find} autofocus onkeydown={(e) => e.key === 'Enter' && go()} />
    <input class="input" placeholder="Replace with (leave empty to delete)" bind:value={replace} onkeydown={(e) => e.key === 'Enter' && go()} />
    <div class="row">
      <label class="row"><input type="checkbox" bind:checked={caseSensitive} /> Match case</label>
      <label class="row"><input type="checkbox" bind:checked={wholeWord} /> Whole words</label>
      <div class="grow"></div>
      <span class="faint">{find ? `${matches} match${matches === 1 ? '' : 'es'}` : ''}</span>
    </div>
    {#if msg}<div class="muted">{msg}</div>{/if}
  </div>
  {#snippet footer()}
    <button class="btn ghost" onclick={() => (store.dialog = null)}>Close</button>
    <button class="btn primary" disabled={!find} onclick={go}>Replace all</button>
  {/snippet}
</Modal>
