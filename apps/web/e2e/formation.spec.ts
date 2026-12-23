import { expect, test, type Page } from '@playwright/test';
import { expectAccessible, signIn, type Persona } from './helpers';

// Forming a group (create-group.md checks C1–C6; API docs/api/identity-and-governance.md part B).
// The seeded Jamii Investment Club is mid-election: Brian is the founder; Grace and Otieno are
// standing and Otieno has voted. The second test walks it all the way to Active, so the tests
// run in order, one project at a time (each project has its own database).

test.describe.configure({ mode: 'serial' });

const as = async (page: Page, who: Persona) => {
  await page.context().clearCookies();
  await signIn(page, who);
};

const jamiiId = async (page: Page) => {
  const { groups } = await (await page.request.get('/api/groups')).json();
  return groups.find((g: { name: string }) => g.name === 'Jamii Investment Club').id as string;
};

const setup = (page: Page) => page.getByRole('region', { name: 'Setting up this group' });

test('C1: a new group has a Founder with no seat, and the election waits for 3 members', async ({ page }) => {
  await signIn(page, 'faith');
  await page.goto('/groups/new');
  await expect(page.getByText('Your members will vote for a Chairperson.')).toBeVisible();
  await expectAccessible(page, 'New group');
  const name = `Formation Test ${Date.now()}`;
  await page.getByLabel('Group name').fill(name);
  await page.getByLabel('What is it for?').fill('Testing group formation');
  await page.getByLabel('Agreed contribution').fill('1000');
  await page.getByLabel('Due day of the month').selectOption('5');
  await page.getByRole('button', { name: 'Create group' }).click();

  // Next step: invite members (the sheet opens), then the setup card.
  await expect(page.getByRole('dialog', { name: 'Invite members' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name })).toBeVisible();
  await expect(page.getByText(/Founder · 1 member(?!s)/)).toBeVisible(); // no seat, just a label
  const card = setup(page);
  await expect(card.getByRole('heading', { name: 'Inviting members' })).toBeVisible();
  await expect(card.getByText('Invite at least 2 more people to start electing a Chair.')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Start chair election' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Contribute' })).toHaveCount(0); // not active: no money moves
  await expectAccessible(page, 'Group inviting');
});

test('C2–C6: vote, elect the Chair, the Chair picks the officials, and the group becomes Active', async ({ page }) => {
  // The founder opens the ballot: two candidates, and only turnout is shown (a secret ballot).
  await as(page, 'brian');
  const id = await jamiiId(page);
  await page.goto(`/groups/${id}`);
  const card = setup(page);
  await expect(card.getByRole('heading', { name: 'Choosing a chair' })).toBeVisible();
  await expect(page.getByText('Founder · 3 members')).toBeVisible();
  await expect(card.getByText('Choose your Chairperson')).toBeVisible();
  await expect(card.getByText('1 of 3 voted')).toBeVisible();
  await expect(card.getByText(/The ballot is secret/)).toBeVisible();
  await expect(card.getByText(/\d+ votes?$/)).toHaveCount(0); // never per-candidate counts while voting
  await expectAccessible(page, 'Ballot');

  const castFor = async (name: RegExp) => {
    await card.getByRole('radio', { name }).click();
    await card.getByRole('button', { name: /Cast my vote|Change my vote/ }).click();
  };
  await expect(card.getByRole('button', { name: 'Cast my vote' })).toBeDisabled(); // nothing chosen yet
  await castFor(/Otieno/);
  await expect(card.getByText('2 of 3 voted')).toBeVisible();
  await expect(card.getByText(/You voted\. You can change your vote/)).toBeVisible();
  await castFor(/Grace/); // change it: allowed until the vote closes
  await expect(card.getByRole('radio', { name: /Grace/ })).toHaveAttribute('aria-checked', 'true');
  await expect(card.getByText('2 of 3 voted')).toBeVisible(); // still one ballot

  // The Votes tab points at the ballot instead of repeating it.
  await page.getByRole('tab', { name: /Votes/ }).click();
  await expect(page.getByText('Chair election')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Go to the ballot' })).toBeVisible();

  // Grace votes for herself: everyone has voted, so it closes at once and she wins (2 of 3).
  await as(page, 'grace');
  await page.goto(`/groups/${id}`);
  await setup(page).getByRole('radio', { name: /Grace/ }).click();
  await setup(page).getByRole('button', { name: 'Cast my vote' }).click();
  await expect(setup(page).getByText('You were elected Chairperson.')).toBeVisible();
  await expectAccessible(page, 'Elected');
  // Until she accepts, the others see who they're waiting for.
  await as(page, 'otieno');
  await page.goto(`/groups/${id}`);
  await expect(setup(page).getByText('Grace Njeri was elected Chairperson.')).toBeVisible();
  await expect(setup(page).getByText('Waiting for them to accept the seat.')).toBeVisible();

  await as(page, 'grace');
  await page.goto(`/groups/${id}`);
  await setup(page).getByRole('button', { name: 'Accept' }).click();
  await expect(setup(page).getByRole('heading', { name: 'Choosing officials' })).toBeVisible();

  // Only the Chair can nominate; the others can't.
  const treasurer = setup(page).getByRole('listitem').filter({ hasText: 'Treasurer' });
  const secretary = setup(page).getByRole('listitem').filter({ hasText: 'Secretary' });
  await treasurer.getByRole('button', { name: 'Nominate' }).click();
  await page.getByRole('dialog', { name: 'Nominate a Treasurer' }).getByRole('radio', { name: /Otieno/ }).click();
  await page.getByRole('button', { name: 'Nominate Otieno' }).click();
  await expect(treasurer.getByText('Waiting for reply')).toBeVisible();
  await secretary.getByRole('button', { name: 'Nominate' }).click();
  await page.getByRole('dialog', { name: 'Nominate a Secretary' }).getByRole('radio', { name: /Brian/ }).click();
  await page.getByRole('button', { name: 'Nominate Brian' }).click();
  await expect(secretary.getByText('Waiting for reply')).toBeVisible();
  await expectAccessible(page, 'Choosing officials');

  // A member who isn't the Chair gets no Nominate buttons.
  await as(page, 'otieno');
  await page.goto(`/groups/${id}`);
  await expect(setup(page).getByRole('button', { name: 'Nominate' })).toHaveCount(0);
  await expect(setup(page).getByText('Grace Njeri (Chairperson) nominated you as Treasurer')).toBeVisible();

  // Brian declines with a reason: the seat frees up and the Chair nominates again.
  await as(page, 'brian');
  await page.goto(`/groups/${id}`);
  await setup(page).getByRole('button', { name: 'Decline' }).click();
  const dialog = page.getByRole('dialog', { name: 'Decline Secretary' });
  await dialog.getByLabel('Reason (optional)').fill('Travelling this month');
  await dialog.getByRole('button', { name: 'Decline Secretary' }).click();
  await expect(setup(page).getByRole('button', { name: 'Accept' })).toHaveCount(0);

  await as(page, 'grace');
  await page.goto(`/groups/${id}`);
  await expect(secretary.getByText('Not chosen yet')).toBeVisible();
  await secretary.getByRole('button', { name: 'Nominate' }).click();
  await page.getByRole('dialog', { name: 'Nominate a Secretary' }).getByRole('radio', { name: /Brian/ }).click();
  await page.getByRole('button', { name: 'Nominate Brian' }).click();
  // …and she can take a nomination back before it's answered.
  await secretary.getByRole('button', { name: 'Withdraw nomination' }).click();
  await expect(secretary.getByText('Not chosen yet')).toBeVisible();
  await secretary.getByRole('button', { name: 'Nominate' }).click();
  await page.getByRole('dialog', { name: 'Nominate a Secretary' }).getByRole('radio', { name: /Brian/ }).click();
  await page.getByRole('button', { name: 'Nominate Brian' }).click();

  // Both accept: the group is Active and the setup card gives way to the wallet.
  await as(page, 'otieno');
  await page.goto(`/groups/${id}`);
  await setup(page).getByRole('button', { name: 'Accept' }).click();
  await expect(setup(page).getByText('Accepted').first()).toBeVisible();
  await as(page, 'brian');
  await page.goto(`/groups/${id}`);
  await setup(page).getByRole('button', { name: 'Accept' }).click();
  await expect(setup(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Contribute' })).toBeVisible();
  await expect(page.getByText('Pending officials')).toHaveCount(0);
  await expectAccessible(page, 'Group active');
});
