import { Injectable } from '@nestjs/common';
import {
  abilities,
  durations,
  parseIntakeContext,
  recencies,
} from './intake-input.js';

const questions = [
  {
    id: 'q5',
    options: abilities,
    prompt: 'What can you do with {skill}?',
  },
  {
    id: 'q6',
    options: durations,
    prompt: 'How long have you been learning or using {skill}?',
  },
  {
    id: 'q7',
    options: recencies,
    prompt: 'When did you last use {skill}?',
  },
] as const;

/** The standard "About you" questions, one set per selected skill. */
@Injectable()
export class IntakeQuestionsService {
  generate(body: unknown) {
    const { selectedSkills } = parseIntakeContext(body);
    return {
      questions: selectedSkills.map((skill) => ({
        skill,
        questions: questions.map(({ id, options, prompt }) => ({
          id,
          text: prompt.replace('{skill}', skill),
          options,
        })),
      })),
    };
  }
}
