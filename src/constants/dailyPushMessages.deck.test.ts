import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DAILY_PUSH_MESSAGES } from './dailyPushMessages';

// Verbatim title/body pairs from Nevermore Optimization Phase 2, slides 7-11.
const DECK: ReadonlyArray<readonly [number, string, string]> = [
  [1, 'A little nudge.', 'Nevermore is here when you’re ready.'],
  [2, 'I knew you’d be back.', 'Or at least I was hoping you would be.'],
  [3, 'Bored? Good.', 'Your brain is probably about to invent some bullshit. Stay awake to it.'],
  [4, 'No clocks. No pressure.', 'Move at your pace. Your truth isn’t on a timer.'],
  [5, 'Anxiety is a bitch.', 'But it doesn’t get to write the next chapter for you.'],
  [6, 'Still you.', 'Whatever you’re working through, don’t lose yourself in the process.'],
  [7, 'Quiet still counts.', 'Not every meaningful moment has to feel dramatic.'],
  [8, 'Your fight. Your rules.', 'Nobody else gets to define what matters to you.'],
  [9, 'Take inventory.', 'Sometimes what’s still on the table matters more than what’s already gone.'],
  [10, 'Something influencing you?', 'Notice it before it starts making decisions for you.'],
  [11, 'Don’t forget your people.', 'Sometimes one honest conversation changes everything.'],
  [12, 'Truth isn’t punishment.', 'Sometimes the truth actually gives something back.'],
  [13, 'Talent doesn’t make anyone bulletproof.', 'Neither does money, intelligence, or having your shit together.'],
  [14, 'Still yours.', 'Pause. Leave. Come back. Nothing here owns you.'],
  [15, 'You don’t owe an explanation.', 'Other people’s discomfort does not automatically become your problem.'],
  [16, 'You’re allowed to disagree with me.', 'That might actually mean this thing is working.'],
  [17, 'Nothing got erased.', 'A bad moment doesn’t delete everything that came before it.'],
  [18, 'Quoth the Raven…', 'Yeah, you already know the rest.'],
  [19, 'Check your life chips.', 'There may be more left on the table than your mind is telling you.'],
  [20, 'Quiet can feel weird.', 'That doesn’t mean something is missing.'],
  [21, 'What’s your real intention?', 'Not the respectable answer. The honest one.'],
  [22, 'Who framed this shit anyway?', 'You’re allowed to question the story you were handed.'],
  [23, 'Pride is sneaky.', 'Sometimes strength looks a lot like asking someone for help.'],
  [24, 'Your body doesn’t care about philosophy.', 'If it’s telling you something important, listen.'],
  [25, 'Pressure shared is pressure weakened.', 'You don’t have to carry every damn thing alone.'],
  [26, 'Go be yourself today.', 'Seriously. Stop making everything a project.'],
  [27, 'Welcome back.', 'No guilt trip. No lecture. Just welcome back.'],
  [28, 'Tell yourself the truth.', 'Quiet lies are still lies.'],
  [29, 'Timing matters.', 'Strategy and procrastination are not always the same thing.'],
  [30, 'Sometimes it’s the fucking weather.', 'Tiny things can move us more than we realize.'],
  [31, 'Shit happens.', 'You still get to decide what happens next.'],
  [32, 'Your mind can lie about loneliness.', 'That doesn’t mean you’re actually alone.'],
  [33, 'The future isn’t a verdict.', 'You’re imagining it, not remembering it.'],
  [34, 'Be a beacon, not a billboard.', 'Live what you know. You don’t have to preach it.'],
  [35, 'Not everything fits a neat little box.', 'Good. Neither do you.'],
  [36, 'Raven or dove?', 'Darkness can teach you something without becoming where you live.'],
  [37, 'You’re allowed to outgrow yesterday’s answers.', 'That’s not failure. That’s movement.'],
  [38, 'You don’t need Nevermore forever.', 'That was never the point.'],
  [39, 'Take the pen.', 'Nobody else gets to narrate your life from here.'],
  [40, 'Nevermore.', 'Keep your truth. Keep your identity. Keep moving.'],
];

describe('daily push copy vs Phase 2 deck', () => {
  it('matches slides 7-11 character for character', () => {
    assert.equal(DAILY_PUSH_MESSAGES.length, DECK.length);
    for (const [day, title, body] of DECK) {
      const msg = DAILY_PUSH_MESSAGES[day - 1];
      assert.equal(msg.day, day);
      assert.equal(msg.title, title, `title day ${day}`);
      assert.equal(msg.body, body, `body day ${day}`);
    }
  });
});
