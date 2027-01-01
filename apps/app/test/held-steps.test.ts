import { expect, test } from 'bun:test';
import { heldSteps, holdSteps, type HeldStep } from '../src/lib/held-steps.ts';

test('the menu of a message offers the steps its waiting row holds, until that row is gone', () => {
  const ran: HeldStep[] = [];
  const run = (step: HeldStep): void => { ran.push(step); };
  expect(heldSteps('one')).toBeNull();
  const dropOld = holdSteps('one', { steps: ['edit', 'delete'], run });
  const drop = holdSteps('one', { steps: ['delete'], run });
  dropOld();
  expect(heldSteps('one')?.steps).toEqual(['delete']);
  expect(heldSteps('two')).toBeNull();
  heldSteps('one')?.run('delete');
  expect(ran).toEqual(['delete']);
  drop();
  expect(heldSteps('one')).toBeNull();
});
