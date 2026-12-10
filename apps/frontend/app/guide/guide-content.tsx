import {
  QUESTION_KINDS,
  QUESTION_TYPES,
  SCORING_MODES_BY_TYPE,
} from '@campus-pubquiz/types';
import { ADMIN_SHORTCUTS } from '@/app/control/admin-keyboard-shortcuts';

interface GuideLink {
  href: string;
  label: string;
  download?: boolean;
}

interface GuideSection {
  title: string;
  paragraphs: string[];
  bullets?: string[];
  link?: GuideLink;
}

const QUESTION_TYPE_BULLETS = QUESTION_TYPES.map(
  (type) =>
    `${QUESTION_KINDS[type].label} — ${QUESTION_KINDS[type].moderatorNote}`,
);

const CSV_TYPE_IDENTIFIERS = QUESTION_TYPES.join(', ');

/** e.g. "Sort / order: one_off, exact or per_item; Match pairs: per_item or one_off" */
export const SCORING_NOTE = QUESTION_TYPES.filter(
  (type) => type in SCORING_MODES_BY_TYPE,
)
  .map((type) => {
    const modes = QUESTION_KINDS[type].scoringModes;
    return `${QUESTION_KINDS[type].label}: ${modes.slice(0, -1).join(', ')} or ${modes.at(-1)}`;
  })
  .join('; ');

const SHORTCUT_BULLETS = Object.values(ADMIN_SHORTCUTS).map(
  (shortcut) => `${shortcut.keyName} — ${shortcut.description}`,
);

const GUIDE_SECTIONS: GuideSection[] = [
  {
    title: 'Before the night',
    paragraphs: [
      'Build the quiz, then check it with Quiz preview (editor, quiz list, waiting session), not a throwaway session.',
      'Open /display on the big screen, /control on your laptop in Chrome or Firefox (not Safari/iPhone).',
      'A block is a run of rounds graded and revealed together, ending at a break.',
    ],
  },
  {
    title: 'Starting a session',
    paragraphs: [
      'Set rules, bonus categories and leagues in Session Settings (lobby), then Start Quiz.',
      "Advance shows the rules, power-ups (if on), the round overview, then round 1's title card; Previous on the rules returns to the lobby.",
    ],
  },
  {
    title: 'Unlisted sessions',
    paragraphs: [
      'The "Show in the game list" switch (Session Settings, lobby only) hides a session; yours marks it "Unlisted".',
      'Open display on Control shows it. Teams join by scanning its QR code, or "Have a game code?".',
    ],
  },
  {
    title: 'Jokers',
    paragraphs: [
      'The "Jokers" switch in Session Settings (lobby only) turns on the round overview too. Each team picks a round whose points count double, bonus awards never (🃏 in Teams).',
      'Next is the joker pick; the big screen shows "N/M picked". "Countdown sound" covers the music.',
      'Close pick (Advance) ends it early; unpicked teams get a random round.',
      'Change a joker in the joker list until that round has started; the phone says it was changed by the quiz master.',
      'A joker round gives the team\'s leaderboard row a "2×" stamp, even on 0 points.',
      'Clue and "Can\'t be doubled" rounds: no joker or extra joker. All of them: no joker pick.',
    ],
  },
  {
    title: 'Versus',
    paragraphs: [
      'The "Versus" switch in Session Settings (pub quiz, lobby only) pits camps against each other: name 2 to 4 sides. A side with teams can\'t be removed; turning Versus off clears every pick.',
      'Teams pick a side on their phone and can switch until the quiz starts. Start Quiz is refused while a team has no side.',
      'To move a team, use its side select in Teams, any time.',
      "The leaderboard bar splits by each side's average points per team, so more teams don't win.",
    ],
  },
  {
    title: 'Power-ups',
    paragraphs: [
      'The "Power-ups" tab (lobby Session Settings) lets teams spend coins: set starting coins and each power-up\'s cost and uses. Teams shows a Coins column.',
      'Seven power-ups: 50/50 and Ask the room (multiple choice), First letter and Letter count (typed answers), Pin one (sort, match), Wider margin (Number), Extra joker (next round doubled).',
      "Ask the room needs 3 other teams' option answers first. A team that rated every round of its last league night carries 2 coins in, even with power-ups off.",
      'Grading names the power-ups each answer used. Never refunded: after an answer-key fix, give the coin back with a coin award. Deleting a shot or selfie award removes its coin.',
    ],
  },
  {
    title: 'Quickfire quizzes',
    paragraphs: [
      'Each quickfire question is its own block: open, countdown, reveal; no break. Faster right answers score more, down to half the points.',
      'Session Settings sets the "Quickfire question timer" (blank: no timer); Advance starts the countdown early. No jokers, power-ups, coins or leagues.',
    ],
  },
  {
    title: 'The Control layout',
    paragraphs: [
      'The phase timer sits beside "Quiz Master" in the sidebar.',
      'The detail column mirrors the big screen: the question (options, margin), a round title card (category, author, Round note) or a break card ("Break N").',
      'Click a question number, T or B to look ahead; the column follows the big screen again on arrival.',
      "The grading list sits full width below, for the detail column's question; a title or break card has none.",
    ],
  },
  {
    title: 'Running questions',
    paragraphs: [
      'Each round opens with its title card, then Advance opens questions one by one. Teams can change answers to any question opened this block.',
      "Advance on a block's last question starts the final countdown, then the break.",
    ],
  },
  {
    title: 'Clue questions',
    paragraphs: [
      'Advance shows the next clue, and on the last clue moves on. Previous hides a clue, but scoring keeps it.',
      "A right answer is worth half a point per clue not yet seen, counting the latest. A team's answer freezes once a new clue is shown (not on the last). Grade right or wrong; Custom for other amounts.",
      'Control and Remote list every clue with its value; unshown ones are greyed.',
    ],
  },
  {
    title: 'Media and sound',
    paragraphs: [
      'Pause and "Play again" show for video or audio; with autoplay off, press Play. Unplayable videos are hidden; Control says so.',
      'Display sound mutes the big screen.',
    ],
  },
  {
    title: 'Grading',
    paragraphs: [
      'Grade an answer as soon as it arrives; finish in the break: the quiz will not leave the break while an answer is ungraded.',
      'Speed round: the 3 fastest right answers per question earn +0.5. Grading lists answers fastest first; ⚡ toggles a bonus on right ones.',
      'A graded answer a team changes is cleared for you to regrade. Grading by question type:',
    ],
    bullets: QUESTION_TYPE_BULLETS,
  },
  {
    title: 'The break and break review',
    paragraphs: [
      'When a block ends, answers close; the big screen shows a break card and timer. Break End Time extends it.',
      "Previous steps back through the block's questions, answers hidden: the break review.",
    ],
  },
  {
    title: 'Show correct answers before break',
    paragraphs: [
      "Shows a block's answers, without verdicts, when it ends; grading can start meanwhile.",
      'Advance from the break opens the leaderboard with verdicts. Previous walks the answers back.',
    ],
  },
  {
    title: 'The reveal',
    paragraphs: [
      'Once graded, Advance reveals the block: each round title card, then each question with its answer. After the last block it ends the quiz.',
    ],
  },
  {
    title: 'Leaderboard, late joiners and ties',
    paragraphs: [
      'Show or hide the leaderboard any time; Advance then reveals one rank at a time, from last place up.',
      'Join overlay on Control shows the QR and join code for late teams.',
      'When teams tie for first, the Showdown panel offers a tiebreak.',
      'The leaderboard card (and the remote\'s Notes) shows the rank just revealed and the next, with callouts teams never see. A 🏆 after each break previews that block\'s board ("Grading not finished" until graded).',
    ],
  },
  {
    title: 'Teams',
    paragraphs: [
      "Teams shows who's connected and answered. Kick removes a team; Kick and ban blocks rejoining and zeroes its ungraded answers (unban: /teams).",
      'A stuck phone offers "Tap to reconnect" after 10 seconds; the big screen shows "Reconnecting…"; /control locks until reconnected.',
      'Each team shows its player count, flagged over the player cap ("max players per team"); nothing is deducted, so give a negative bonus.',
      'To correct a count, press Edit, 1-20, Save.',
      'Bonus points: team menu, Award bonus, pick category, points. With power-ups on, a shot or selfie also gives 2 coins (pre-filled Coins field; edit it, or go negative to take).',
      'A team forgot its code: Show team code (/teams, actions menu); it can rejoin with its name and code. If it joined anew, press "Merge with…" on its page after the night; a merge can\'t be undone.',
    ],
  },
  {
    title: 'Feedback from teams',
    paragraphs: [
      'The "Collect feedback" switch in Session Settings (on by default, lobby only) makes phones show a "Rate these rounds" card each break and a form after "Quiz complete!". Anonymous results: session stats.',
    ],
  },
  {
    title: 'Remote and keyboard shortcuts',
    paragraphs: [
      'Remote (Sessions page), for your phone: Previous, Advance, leaderboard, next-up preview and notes.',
      'These shortcuts work on Control except while typing in a form field:',
    ],
    bullets: SHORTCUT_BULLETS,
  },
  {
    title: 'Ending',
    paragraphs: [
      'The quiz ends after the last reveal or with End Quiz; Close Session shuts it down.',
    ],
  },
  {
    title: 'Creating a quiz',
    paragraphs: [
      '"New Quiz" on the Sessions page opens the editor. Fill rounds by hand or import a CSV.',
      'To add to a saved quiz, tick "Add to quiz instead of replacing".',
    ],
    bullets: [
      "Pick the mode (Pub or Quickfire) first; it's permanent. Quickfire imports refuse other types; blank points become 1000.",
      'Round note: up to 500 characters, for Remote and the Control title card. "Show on screen" adds the big screen; phones never see it.',
      'Question notes: tick "Show on screen at reveal" to show them under the answer.',
      'Media URL: picture, audio, YouTube or video link (Shorts as /shorts/ links).',
      `Number: the margin row has a number field and % / absolute switch. CSV: {margin: "5%"}; {scoring: …} sets ${SCORING_NOTE}.`,
      'Video: "Hide video (sound only)" covers it until the reveal. CSV: {hideVideo: true}.',
      'Clip and Reveal times take seconds, M:SS or H:MM:SS. Blank Reveal times replay the clip; 0 plays it whole. CSV: {start: "1:22", end: "2:20", revealStart: "2:30"}.',
      `CSV: one row per question; break_after = 1 on any round row ends its block. By hand, fill category, author, round_note, show_round_note (1 = on screen), not_doubled (1 = no joker), speed_round (1 = speed), notes, show_note (1 = at reveal). The type column takes ${CSV_TYPE_IDENTIFIERS}.`,
    ],
    link: {
      href: '/sample-quiz-import.csv',
      label: 'Download sample CSV template',
      download: true,
    },
  },
];

export function GuideContent() {
  return (
    <div className="flex flex-col gap-8 text-left max-w-3xl">
      <h1 className="text-center font-display text-3xl">
        <span className="text-magenta">Moderator Guide</span>
      </h1>
      {GUIDE_SECTIONS.map((section) => (
        <section key={section.title} className="flex flex-col gap-2">
          <h2 className="font-display text-xl text-cyan">{section.title}</h2>
          {section.paragraphs.map((paragraph) => (
            <p key={paragraph} className="text-lg">
              {paragraph}
            </p>
          ))}
          {section.bullets && (
            <ul className="flex flex-col gap-2 pl-1">
              {section.bullets.map((bullet) => (
                <li key={bullet} className="flex items-start gap-3 text-lg">
                  <span aria-hidden="true" className="text-cyan">
                    •
                  </span>
                  <span>{bullet}</span>
                </li>
              ))}
            </ul>
          )}
          {section.link && (
            <a
              href={section.link.href}
              download={section.link.download}
              className="mt-1 self-start rounded-lg border-2 border-cyan px-4 py-2 font-extrabold text-cyan underline"
            >
              {section.link.label}
            </a>
          )}
        </section>
      ))}
    </div>
  );
}
