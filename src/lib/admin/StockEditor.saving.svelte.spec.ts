import { page } from 'vitest/browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../design/design.css';
import StockEditor from './StockEditor.svelte';

// SvelteKit's form handling needs a running app, so this stands in for the server. A save waits
// until the test lets it finish, so a test can act while a save is still running.
const server = vi.hoisted(() => ({
  sent: [] as FormData[],
  finish: [] as (() => void)[]
}));

vi.mock('$app/forms', () => ({
  enhance: (
    form: HTMLFormElement,
    submit: (input: { formData: FormData; cancel: () => void }) => unknown
  ) => {
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const formData = new FormData(form);
      let cancelled = false;
      const after = (await submit({
        formData,
        cancel() {
          cancelled = true;
        }
      })) as
        | ((input: {
            result: { type: string };
            update: (options?: unknown) => Promise<void>;
          }) => Promise<void>)
        | void;
      if (cancelled || typeof after !== 'function') return;
      server.sent.push(formData);
      await new Promise<void>((resolve) => server.finish.push(resolve));
      await after({ result: { type: 'success' }, update: async () => {} });
    });
  }
}));

beforeEach(() => {
  server.sent = [];
  server.finish = [];
});

const customers = [
  {
    id: 'south',
    name: 'Sam South',
    roastery: '',
    email: '',
    phone: '',
    street: '',
    postalCode: '',
    city: '',
    country: ''
  }
];

const sale = {
  id: 'sale-1',
  customerId: 'south',
  bags: 2,
  comment: '',
  shipping: 'to-ship' as const,
  invoice: 'to-issue' as const,
  storage: 'ballario' as const
};

const washed = {
  id: 'washed',
  origin: 'Fully Washed K3',
  crop: '2026',
  arrived: 10,
  sales: [sale]
};
const natural = { id: 'natural', origin: 'Natural K3', crop: '2026', arrived: 5, sales: [] };

/** The orders of a coffee in the book sent with a save. */
function ordersSent(save: number, lotId: string): { id: string; comment: string }[] {
  return JSON.parse(String(server.sent[save]?.get('book')))[lotId].sales;
}

describe('StockEditor saving', () => {
  it('saves a change made while another save is running, once that save is done', async () => {
    render(StockEditor, { props: { customers, lots: [washed] } });
    const lot = page.getByRole('region', { name: 'Fully Washed K3 · 2026' });
    await lot.getByRole('heading', { name: 'Fully Washed K3 · 2026' }).click();

    await lot.getByRole('button', { name: 'Edit order 1, Fully Washed K3' }).click();
    await lot.getByLabelText('Comment 1, Fully Washed K3', { exact: true }).fill('edited');
    await lot.getByRole('button', { name: 'Done editing order 1, Fully Washed K3' }).click();
    await expect.poll(() => server.sent.length).toBe(1);

    await lot.getByRole('button', { name: 'Remove order 1, Fully Washed K3' }).click();
    expect(server.sent).toHaveLength(1);

    server.finish[0]?.();
    await expect.poll(() => server.sent.length).toBe(2);
    expect(ordersSent(0, 'washed').map((order) => order.comment)).toEqual(['edited']);
    expect(ordersSent(1, 'washed')).toEqual([]);
  });

  it('says there are changes that are not saved yet, until they are', async () => {
    render(StockEditor, { props: { customers, lots: [washed] } });
    const lot = page.getByRole('region', { name: 'Fully Washed K3 · 2026' });
    await lot.getByRole('heading', { name: 'Fully Washed K3 · 2026' }).click();

    await expect.element(page.getByText('Not saved yet')).not.toBeInTheDocument();

    await lot.getByRole('button', { name: 'Edit order 1, Fully Washed K3' }).click();
    await lot.getByLabelText('Bags 1, Fully Washed K3', { exact: true }).fill('3');
    await expect.element(page.getByText('Not saved yet')).toBeVisible();

    await lot.getByRole('button', { name: 'Done editing order 1, Fully Washed K3' }).click();
    await expect.poll(() => server.sent.length).toBe(1);
    server.finish[0]?.();

    await expect.element(page.getByText('Not saved yet')).not.toBeInTheDocument();
  });

  it('asks the browser to confirm leaving only while there are unsaved changes', async () => {
    render(StockEditor, { props: { customers, lots: [washed] } });
    const lot = page.getByRole('region', { name: 'Fully Washed K3 · 2026' });
    await lot.getByRole('heading', { name: 'Fully Washed K3 · 2026' }).click();

    const leave = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(leave()).toBe(false);

    await lot.getByRole('button', { name: 'Edit order 1, Fully Washed K3' }).click();
    await lot.getByLabelText('Bags 1, Fully Washed K3', { exact: true }).fill('3');
    await expect.poll(leave).toBe(true);
  });

  it('says nothing is saved when another coffee has too many bags ordered', async () => {
    render(StockEditor, {
      props: {
        customers,
        lots: [{ ...washed, sales: [{ ...sale, bags: 12 }] }, natural]
      }
    });
    const other = page.getByRole('region', { name: 'Natural K3 · 2026' });
    await other.getByRole('heading', { name: 'Natural K3 · 2026' }).click();
    await other.getByRole('button', { name: 'Add order for Natural K3' }).click();
    await other
      .getByLabelText('Customer 1, Natural K3', { exact: true })
      .selectOptions('Sam South');
    await other.getByLabelText('Bags 1, Natural K3', { exact: true }).fill('1');
    await other.getByRole('button', { name: 'Done editing order 1, Natural K3' }).click();

    expect(server.sent).toHaveLength(0);
    await expect.element(page.getByText('Not saved yet. Fix Fully Washed K3 first.')).toBeVisible();
  });
});
