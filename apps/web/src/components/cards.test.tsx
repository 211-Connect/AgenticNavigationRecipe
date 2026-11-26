// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { EmergencyBox } from './emergency-box';
import { QuestionCard } from './question-card';
import { ResourceCard, type ResourceOptionData } from './resource-card';

afterEach(cleanup);

const resource: ResourceOptionData = {
  id: 'r1',
  name: 'Veterans Housing and Employment Program',
  organization: 'Example Veterans Services',
  phone: '(555) 010-002',
  hours: 'Mon-Fri 9:00 am - 5:00 pm',
  directionsUrl: 'https://www.google.com/maps/dir/?api=1&destination=47.6,-122.3',
  covers: ['Keeping My Home', 'Finding a Job'],
};

describe('ResourceCard', () => {
  it('is read-only when it is given no actions', () => {
    render(<ResourceCard resource={resource} />);
    expect(screen.queryByTestId('add-to-plan')).toBeNull();
    expect(screen.queryByTestId('dismiss')).toBeNull();
    expect(screen.getByRole('link', { name: 'Call' })).toBeTruthy();
  });

  it('shows the needs it covers by their plain labels, never the codes', () => {
    render(<ResourceCard resource={resource} added={false} onAdd={vi.fn()} onDismiss={vi.fn()} />);
    const covers = within(screen.getByTestId('matched-needs'));
    expect(covers.getByText('Keeping My Home')).toBeTruthy();
    expect(covers.getByText('Finding a Job')).toBeTruthy();
    expect(screen.queryByText('N-HOU-02')).toBeNull();
  });

  it('makes Call a tel: link and Directions a maps link', () => {
    render(<ResourceCard resource={resource} added={false} onAdd={vi.fn()} onDismiss={vi.fn()} />);
    expect(screen.getByRole('link', { name: 'Call' }).getAttribute('href')).toBe('tel:555010002');
    expect(screen.getByRole('link', { name: 'Directions' }).getAttribute('href')).toContain('google.com/maps/dir');
  });

  it('sends Add and Dismiss as taps, and locks Add once added', () => {
    const onAdd = vi.fn();
    const onDismiss = vi.fn();
    const { rerender } = render(
      <ResourceCard resource={resource} added={false} onAdd={onAdd} onDismiss={onDismiss} />,
    );
    fireEvent.click(screen.getByTestId('add-to-plan'));
    fireEvent.click(screen.getByTestId('dismiss'));
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    rerender(<ResourceCard resource={resource} added onAdd={onAdd} onDismiss={onDismiss} />);
    const add = screen.getByTestId('add-to-plan') as HTMLButtonElement;
    expect(add.textContent).toContain('Added');
    expect(add.disabled).toBe(true);
  });
});

describe('EmergencyBox', () => {
  const hotlines = [
    { label: 'Suicide and Crisis Lifeline', number: '988' },
    { label: 'Emergency', number: '911' },
  ];

  it('draws exactly the hotlines it is given, as tap-to-call links', () => {
    render(<EmergencyBox stem="Are you in danger right now?" hotlines={hotlines} />);
    const links = screen.getAllByRole('link');
    expect(links.map((l) => l.getAttribute('href'))).toEqual(['tel:988', 'tel:911']);
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('adds no numbers of its own when none are sent', () => {
    render(<EmergencyBox stem="Are you in danger right now?" hotlines={[]} />);
    expect(screen.queryAllByRole('link')).toHaveLength(0);
  });
});

describe('QuestionCard', () => {
  it('draws the emergency question inline when it is not a popup, and answers with a tap', () => {
    const onAnswer = vi.fn();
    render(
      <QuestionCard
        onAnswer={onAnswer}
        question={{
          kind: 'emergency', id: 'emergency', type: 'emergency', placement: 'before_results',
          stem: 'Are you or someone else in danger right now?',
          hotlines: [{ label: 'Crisis line', number: '988' }],
          options: [{ label: 'Yes, I am in danger', value: 'U-0', parameter: 'urgency' }],
        }}
      />,
    );
    expect(screen.getByTestId('emergency').getAttribute('data-soft')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Yes, I am in danger' }));
    expect(onAnswer).toHaveBeenCalledWith({ picked: ['U-0'] });
  });
});
