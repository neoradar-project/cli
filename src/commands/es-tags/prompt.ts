import readline from "readline";

import { Answer, Decisions, Question, formatQuestion } from "./mapper";
import { isCatalogKey, LABEL_CLICK_ACTIONS } from "./tables";

// Resolves to null when the input has ended.
export type Ask = (prompt: string) => Promise<string | null>;

export interface PromptIo {
  ask: Ask;
  print: (text: string) => void;
}

// Asks each question until it has an answer, saving after every one, so a stopped run keeps what was said.
// Returns false when the user stopped (q) or the input ended before every question was answered.
export async function askQuestions(questions: Question[], decisions: Decisions, io: PromptIo, save: (decisions: Decisions) => void): Promise<boolean> {
  for (let index = 0; index < questions.length; index++) {
    const question = questions[index];
    io.print(`\n${formatQuestion(question, index + 1, questions.length)}\n  q) stop here; the answers so far are saved`);
    for (;;) {
      const raw = await io.ask("> ");
      if (raw === null) return false;
      const reply = raw.trim();
      if (reply === "") continue;
      if (reply === "q") return false;
      const parsed = parseReply(question, reply);
      if ("refused" in parsed) {
        io.print(`  ${parsed.refused}`);
        continue;
      }
      decisions[question.key] = { name: question.name, answer: parsed.answer };
      save(decisions);
      break;
    }
  }
  return true;
}

export function parseReply(question: Question, reply: string): { answer: Answer } | { refused: string } {
  if (/^\d+$/.test(reply)) {
    const number = Number(reply);
    if (number === 0) {
      if (question.kind === "item" || question.kind === "function") return { answer: { leaveOut: true } };
      return { refused: "0 is not an option here" };
    }
    if (question.items && number <= question.items.length) return { answer: { use: question.items[number - 1].render } };
    if (question.actions && number <= question.actions.length) return { answer: { action: question.actions[number - 1].action } };
    if (question.choices && number <= question.choices.length) return { answer: { choice: question.choices[number - 1].id } };
    return { refused: `${number} is not one of the options` };
  }
  if (question.kind === "item") {
    const text = /^text:\s*"(.*)"$/.exec(reply) ?? /^text:(.*)$/.exec(reply);
    if (text) return { answer: { text: text[1] } };
    if (isCatalogKey(reply)) return { answer: { use: [{ itemName: reply }] } };
    return { refused: `${reply} is not a catalog item name (src/definitions/es-tags/neoradar-catalog.json lists them)` };
  }
  if (question.kind === "function") {
    if (LABEL_CLICK_ACTIONS.includes(reply)) return { answer: { action: reply } };
    return { refused: `${reply} is not a click action a radar label takes` };
  }
  return { refused: "type the number of an option" };
}

export function terminalIo(): PromptIo & { close: () => void } {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  let ended = false;
  const waiting: ((value: string | null) => void)[] = [];
  rl.on("close", () => {
    ended = true;
    waiting.splice(0).forEach((resolve) => resolve(null));
  });
  return {
    ask: (prompt) =>
      new Promise((resolve) => {
        if (ended) return resolve(null);
        waiting.push(resolve);
        rl.question(prompt, (answer) => {
          waiting.splice(waiting.indexOf(resolve), 1);
          resolve(answer);
        });
      }),
    print: (text) => console.log(text),
    close: () => rl.close(),
  };
}
