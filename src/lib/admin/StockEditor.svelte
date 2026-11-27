<script lang="ts">
  import { untrack } from 'svelte';
  import { enhance, type SubmitFunction } from '$app/forms';
  import { beforeNavigate } from '$app/navigation';
  import Text from '#lib/design/Text.svelte';
  import type { CustomerRecord } from '#lib/home/customer-log.ts';
  import { soldOut, type StockEditorLot } from '#lib/home/stock-book.ts';
  import { CENTRAL_STORAGE, type StorageBook } from '#lib/home/storage-book.ts';
  import { blankSale, overbooked, type DraftLot } from './draft-stock.ts';
  import StockLotCard from './StockLotCard.svelte';
  import Tabs from './Tabs.svelte';

  let {
    lots,
    customers,
    storageBook = {},
    form = null
  }: {
    lots: StockEditorLot[];
    customers: CustomerRecord[];
    /** The bags each counted storage started with, so no storage can be ordered past what it holds. */
    storageBook?: StorageBook;
    form?: { saved?: boolean; message?: string } | null;
  } = $props();

  let draft = $state(untrack(() => toDraft(lots)));

  function toDraft(rows: StockEditorLot[]): DraftLot[] {
    return rows.map((lot) => ({
      id: lot.id,
      origin: lot.origin,
      crop: lot.crop,
      arrived: String(lot.arrived),
      sales: lot.sales.map((sale) => ({
        id: sale.id,
        customerId: sale.customerId,
        bags: String(sale.bags),
        comment: sale.comment,
        shipping: sale.shipping,
        invoice: sale.invoice,
        storage: sale.storage
      }))
    }));
  }

  function addSale(lot: DraftLot) {
    lot.sales.push({
      id: crypto.randomUUID(),
      customerId: '',
      bags: '',
      comment: '',
      shipping: 'to-ship',
      invoice: 'to-issue',
      storage: CENTRAL_STORAGE.value
    });
  }

  function removeSale(lot: DraftLot, id: string) {
    lot.sales = lot.sales.filter((sale) => sale.id !== id);
  }

  function bookOf(rows: DraftLot[]) {
    return JSON.stringify(
      Object.fromEntries(
        rows.map((lot) => [
          lot.id,
          {
            arrived: lot.arrived,
            sales: lot.sales.map((sale) => ({
              id: sale.id,
              customerId: sale.customerId,
              bags: sale.bags,
              comment: sale.comment,
              shipping: sale.shipping,
              invoice: sale.invoice,
              storage: sale.storage
            }))
          }
        ])
      )
    );
  }

  const bookJson = $derived(bookOf(draft));
  // What is worth saving. A blank order row is ignored, so adding one is not yet a change.
  const changesJson = $derived(
    bookOf(draft.map((lot) => ({ ...lot, sales: lot.sales.filter((sale) => !blankSale(sale)) })))
  );
  // The last book the server confirmed.
  let savedJson = $state(untrack(() => changesJson));
  const unsaved = $derived(changesJson !== savedJson);

  const overbookedLot = $derived(draft.find((lot) => overbooked(lot, storageBook[lot.id] ?? {})));

  // Sorted by the saved book, not the draft, so a coffee does not vanish while it is being edited.
  const soldOutIds = $derived(new Set(lots.filter(soldOut).map((lot) => lot.id)));
  const tabs = $derived([
    { id: 'in-stock', label: 'In stock' },
    { id: 'sold-out', label: 'Sold out' }
  ]);
  let tab = $state('in-stock');
  const shown = $derived(draft.filter((lot) => soldOutIds.has(lot.id) === (tab === 'sold-out')));
  const hiddenOverbooked = $derived(
    overbookedLot && !shown.includes(overbookedLot) ? overbookedLot : undefined
  );

  let formElement: HTMLFormElement | undefined = $state();

  let saving = $state(false);
  // Set when the admin asks for a save while one is running. One more follows it, with everything
  // typed since, so two saves never cross on the way and the older one never wins.
  let again = false;

  const save: SubmitFunction = ({ formData, cancel }) => {
    if (overbookedLot) return cancel();
    if (saving) {
      again = true;
      return cancel();
    }
    saving = true;
    const sentJson = changesJson;
    formData.set('book', bookJson);
    return async ({ result, update }) => {
      try {
        if (result.type === 'success') {
          savedJson = sentJson;
          for (const lot of draft) {
            lot.sales = lot.sales.filter((sale) => !blankSale(sale));
          }
        }
        // The form is the live editor, so a reset would blank the fields the admin keeps working in.
        await update({ reset: false });
      } finally {
        saving = false;
        if (again) {
          again = false;
          formElement?.requestSubmit();
        }
      }
    };
  };

  // Moving to another page of the site. Closing or reloading the tab is handled on the window.
  beforeNavigate(({ cancel, type }) => {
    if (type === 'leave' || !unsaved) return;
    if (!confirm('Some changes are not saved yet. Leave anyway?')) cancel();
  });
</script>

<svelte:window
  onbeforeunload={(event) => {
    if (unsaved) event.preventDefault();
  }}
/>

<form bind:this={formElement} method="POST" action="?/save" use:enhance={save} autocomplete="off">
  <input type="hidden" name="book" value={bookJson} />
  {#if form?.saved && !unsaved}
    <Text>Saved. The coffee page now shows what’s left.</Text>
  {/if}
  {#if form?.message}
    <p role="alert">{form.message}</p>
  {/if}
  {#if overbookedLot}
    <p role="alert">
      Not saved yet. Fix {overbookedLot.origin} first.{hiddenOverbooked
        ? ' It is on the other tab.'
        : ''}
    </p>
  {:else if unsaved}
    <p role="status">{saving ? 'Saving…' : 'Not saved yet. Click Done to save.'}</p>
  {/if}
  <Tabs {tabs} bind:selected={tab} label="Coffees">
    {#if shown.length === 0}
      <Text>{tab === 'sold-out' ? 'No coffee has sold out yet.' : 'No coffee in stock.'}</Text>
    {/if}
    {#each shown as lot (lot.id)}
      {@const index = draft.indexOf(lot)}
      <StockLotCard
        bind:lot={draft[index]}
        {customers}
        storage={storageBook[lot.id] ?? {}}
        blockedBy={overbookedLot?.origin}
        onadd={() => addSale(draft[index])}
        onremove={(id) => {
          removeSale(draft[index], id);
          formElement?.requestSubmit();
        }}
        ondone={() => formElement?.requestSubmit()}
      />
    {/each}
  </Tabs>
</form>
