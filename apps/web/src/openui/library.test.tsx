// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { createParser, Renderer } from '@openuidev/react-lang';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CarePlan } from '@care-plan/ui-types';

import { CarePlanContextObject, type CarePlanContext } from '@/lib/care-plan-context';
import { Hold } from '@/lib/hold';

import { carePlanLibrary } from './library';

afterEach(cleanup);

// Golden programs written by the agent (tests/test_openui.py keeps them current).
const golden = (name: string) =>
  readFileSync(path.resolve(__dirname, '../../../../fixtures/openui', `${name}.openui`), 'utf8');

type Node = { typeName: string; props: Record<string, unknown> };
const parse = (text: string) => {
  const result = createParser(carePlanLibrary.toJSONSchema()).parse(text);
  return { root: result.root as unknown as Node, meta: result.meta };
};

function withPlan(plan: CarePlan, overrides: Partial<CarePlanContext> = {}) {
  const value: CarePlanContext = {
    activity: null, messages: [], plan, calls: [], ready: true, running: false, hasMessages: true, hold: new Hold(),
    act: vi.fn(), send: vi.fn(async () => {}), ...overrides,
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <CarePlanContextObject.Provider value={value}>{children}</CarePlanContextObject.Provider>
  );
  return { value, wrapper };
}

describe('what the agent writes, read by the page library', () => {
  it('parses every golden program with no errors and nothing dropped', () => {
    for (const name of ['veteran_home', 'hospital_walker', 'hostile_text']) {
      const { root, meta } = parse(golden(name));
      expect(meta.errors, name).toEqual([]);
      expect(meta.unresolved, name).toEqual([]);
      expect(meta.orphaned, name).toEqual([]);
      expect(root.typeName, name).toBe('ResourceCarousel');
    }
  });

  it('puts each argument in the prop the agent meant', () => {
    const { root } = parse(golden('veteran_home'));
    expect(root.props).toMatchObject({
      needCode: 'N-HOU-02', needLabel: 'Keeping My Home', urgency: 'U-3', urgencyLabel: 'Ongoing',
      query: 'rent assistance veterans', total: 5,
    });
    const options = root.props.options as Node[];
    expect(options).toHaveLength(4);
    expect(options[0].typeName).toBe('ResourceOption');
    expect(options[0].props).toMatchObject({
      id: 'fixture-002',
      name: 'Veterans Housing and Employment Program',
      organization: 'Example Veterans Services',
      fit: 'Covers Keeping My Home',
      covers: ['Keeping My Home', 'Finding a Job'],
      hours: 'Mon-Fri 9:00 am - 5:00 pm',
      phone: '(555) 010-002',
      website: 'https://example.org/',
      address: '102 Example Ave, Seattle, WA 98104',
      source: 'Washington 211 (synthetic fixture)',
    });
    expect(String(options[0].props.directionsUrl)).toContain('google.com/maps/dir');
  });

  it('keeps text from V2 as text, whatever is in it', () => {
    const { root } = parse(golden('hostile_text'));
    const [option] = root.props.options as Node[];
    expect(option.props.name).toBe('The "Open Door"\nCenter');
    expect(option.props.description).toBe('Line one\nLine two — ünï $var {braces} @Run');
    expect(option.props.ages).toBe('Ages 60 and up');
    expect(option.props.organization).toBeNull();
  });

  it('describes itself to a model, for a fork that lets the model compose', () => {
    const prompt = carePlanLibrary.prompt();
    expect(prompt).toContain('ResourceCarousel(needCode');
    expect(prompt).toContain('ResourceOption(id');
  });
});

describe('the carousel, rendered from an OpenUI program', () => {
  const plan: CarePlan = { needs: [{ code: 'N-HOU-02', label: 'Keeping My Home', resources: [] }], dismissed: [] };

  it('shows every option, and the card of the picked one', () => {
    const { wrapper } = withPlan(plan);
    render(<Renderer response={golden('veteran_home')} library={carePlanLibrary} />, { wrapper });
    const options = screen.getAllByRole('radio');
    expect(options).toHaveLength(4);
    expect(options[0].getAttribute('aria-checked')).toBe('true');
    expect(within(options[0]).getByText('Covers Keeping My Home')).toBeTruthy();
    expect(within(options[0]).getByText('Option 1 of 4')).toBeTruthy();
    const card = screen.getByTestId('resource-card');
    expect(card.getAttribute('data-resource-id')).toBe('fixture-002');

    fireEvent.click(options[2]);
    expect(screen.getAllByRole('radio')[2].getAttribute('aria-checked')).toBe('true');
    expect(screen.getByTestId('resource-card').getAttribute('data-resource-id')).toBe('fixture-004');
    expect(within(screen.getByTestId('resource-card')).getByText('Emergency Rent Assistance')).toBeTruthy();
  });

  it('moves between options with the arrow keys and the buttons', () => {
    const { wrapper } = withPlan(plan);
    render(<Renderer response={golden('veteran_home')} library={carePlanLibrary} />, { wrapper });
    fireEvent.keyDown(screen.getByRole('radiogroup'), { key: 'ArrowRight' });
    expect(screen.getAllByRole('radio')[1].getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(screen.getByRole('radiogroup'), { key: 'End' });
    expect(screen.getAllByRole('radio')[3].getAttribute('aria-checked')).toBe('true');
    expect((screen.getByRole('button', { name: 'Next option' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Previous option' }));
    expect(screen.getAllByRole('radio')[2].getAttribute('aria-checked')).toBe('true');
    // Only the picked option is a tab stop.
    expect(screen.getAllByRole('radio').map((o) => o.getAttribute('tabindex'))).toEqual(['-1', '-1', '0', '-1']);
  });

  it('sends Add and Dismiss as OpenUI actions with the ids', () => {
    const { wrapper } = withPlan(plan);
    const onAction = vi.fn();
    render(<Renderer response={golden('veteran_home')} library={carePlanLibrary} onAction={onAction} />, { wrapper });
    fireEvent.click(screen.getByTestId('add-to-plan'));
    expect(onAction).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'add_to_plan', params: { resource_id: 'fixture-002', need_code: 'N-HOU-02' } }),
    );
    fireEvent.click(screen.getByTestId('dismiss'));
    expect(onAction).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'dismiss_resource', params: { resource_id: 'fixture-002' } }),
    );
  });

  it('reads added and dismissed from the shared care plan', () => {
    const { wrapper } = withPlan({
      needs: [{ code: 'N-HOU-02', label: 'Keeping My Home', resources: [{ id: 'fixture-003', name: 'x' }] }],
      dismissed: ['fixture-002'],
    });
    render(<Renderer response={golden('veteran_home')} library={carePlanLibrary} />, { wrapper });
    const options = screen.getAllByRole('radio');
    expect(options).toHaveLength(3); // the dismissed one is gone
    expect(options[0].getAttribute('data-resource-id')).toBe('fixture-003');
    expect(within(options[0]).getByText('In your plan')).toBeTruthy();
    expect(screen.getByTestId('add-to-plan').textContent).toContain('Added');
  });

  it('locks the actions while the agent is running', () => {
    const { wrapper } = withPlan(plan, { running: true });
    render(<Renderer response={golden('veteran_home')} library={carePlanLibrary} />, { wrapper });
    expect((screen.getByTestId('add-to-plan') as HTMLButtonElement).disabled).toBe(true);
    // Looking through the options is still allowed.
    fireEvent.click(screen.getAllByRole('radio')[1]);
    expect(screen.getAllByRole('radio')[1].getAttribute('aria-checked')).toBe('true');
  });
});
