// Fixture for buildReport. The `reports` below were produced by the OpenRouter-based createReport (the code before F7 moved to MCP)
// from the same `outputs`, with 2 away-outside-question events. buildReport must keep returning exactly these.
import type { AiAssessmentAnswer, AiAssessmentQuestion, AiAssessmentReport, AiAssessmentSetup } from '@bs23/contracts';

export const REPORT_FIXTURE = {
  "setup": {
    "candidate": {
      "fullName": "Rafi",
      "employeeId": "BS23001",
      "totalExperience": "In training since 2026-10-01"
    },
    "topics": [
      "Git basics",
      "Sprint work"
    ],
    "depth": "INTERMEDIATE",
    "durationMin": 30,
    "topicExperience": "Sprint tasks in the period:\n- Fix login (done)",
    "types": [
      "AUTO"
    ]
  },
  "questions": [
    {
      "id": 1,
      "type": "MCQ",
      "topic": "Git basics",
      "text": "What does rebase do?",
      "options": [
        "Replays commits on a new base",
        "Deletes a branch",
        "Pushes to remote",
        "Squashes the stash"
      ],
      "correctOption": 0,
      "expectedPoints": []
    },
    {
      "id": 2,
      "type": "THEORY",
      "topic": "Sprint work",
      "text": "The login fix broke sessions. What now?",
      "options": [],
      "correctOption": null,
      "expectedPoints": [
        "rollback"
      ]
    },
    {
      "id": 3,
      "type": "PSEUDOCODE",
      "topic": "Sprint work",
      "text": "Write the steps to retry a failed login call.",
      "options": [],
      "correctOption": null,
      "expectedPoints": [
        "retry limit",
        "backoff"
      ]
    }
  ],
  "answers": [
    {
      "questionId": 1,
      "answer": "",
      "selectedOption": 0,
      "secondsTaken": 20,
      "pasteCount": 0,
      "tabLeaveCount": 0
    },
    {
      "questionId": 2,
      "answer": "Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. ",
      "selectedOption": null,
      "secondsTaken": 20,
      "pasteCount": 1,
      "tabLeaveCount": 1
    },
    {
      "questionId": 3,
      "answer": "call; if fail call again",
      "selectedOption": null,
      "secondsTaken": 60,
      "pasteCount": 0,
      "tabLeaveCount": 0
    }
  ],
  "outputs": {
    "full": {
      "answers": [
        {
          "questionId": 2,
          "score": 80.6,
          "comment": " Clear "
        },
        {
          "questionId": 3,
          "score": 140,
          "comment": "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
        },
        {
          "questionId": 99,
          "score": 5,
          "comment": "stray"
        }
      ],
      "summary": "  ok  ",
      "gaps": [
        {
          "topic": "Sprint work",
          "gap": "no rollback plan",
          "severity": "HIGH"
        },
        {
          "topic": "T",
          "gap": "g",
          "severity": "weird"
        },
        "junk"
      ],
      "lessonPlan": [
        {
          "step": 7,
          "focus": "Rollback",
          "activities": [
            "Practise",
            "",
            "Review"
          ],
          "duration": "1 week"
        }
      ],
      "aiUse": {
        "likelihood": "MEDIUM",
        "signals": [
          "generic wording",
          ""
        ]
      }
    },
    "empty": {},
    "partial": {
      "answers": [
        {
          "questionId": 2,
          "score": "high",
          "comment": 5
        }
      ],
      "aiUse": {
        "likelihood": "HIGH"
      }
    }
  },
  "reports": {
    "full": {
      "assessmentDate": "2026-12-04",
      "candidate": {
        "fullName": "Rafi",
        "employeeId": "BS23001",
        "totalExperience": "In training since 2026-10-01"
      },
      "topics": [
        "Git basics",
        "Sprint work"
      ],
      "depth": "INTERMEDIATE",
      "verdict": "READY_FOR_INDUSTRY",
      "score": 94,
      "summary": "ok",
      "transcript": [
        {
          "questionId": 1,
          "type": "MCQ",
          "topic": "Git basics",
          "question": "What does rebase do?",
          "answer": "Replays commits on a new base",
          "options": [
            "Replays commits on a new base",
            "Deletes a branch",
            "Pushes to remote",
            "Squashes the stash"
          ],
          "correctOption": 0,
          "score": 100,
          "comment": "Correct."
        },
        {
          "questionId": 2,
          "type": "THEORY",
          "topic": "Sprint work",
          "question": "The login fix broke sessions. What now?",
          "answer": "Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. ",
          "options": [],
          "correctOption": null,
          "score": 81,
          "comment": "Clear"
        },
        {
          "questionId": 3,
          "type": "PSEUDOCODE",
          "topic": "Sprint work",
          "question": "Write the steps to retry a failed login call.",
          "answer": "call; if fail call again",
          "options": [],
          "correctOption": null,
          "score": 100,
          "comment": "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
        }
      ],
      "gaps": [
        {
          "topic": "Sprint work",
          "gap": "no rollback plan",
          "severity": "HIGH"
        },
        {
          "topic": "T",
          "gap": "g",
          "severity": "LOW"
        }
      ],
      "lessonPlan": [
        {
          "step": 1,
          "focus": "Rollback",
          "activities": [
            "Practise",
            "Review"
          ],
          "duration": "1 week"
        }
      ],
      "aiUse": {
        "likelihood": "HIGH",
        "signals": [
          {
            "source": "measured",
            "signal": "Question 2: 615 characters in 20 seconds, faster than typing."
          },
          {
            "source": "measured",
            "signal": "Question 2: text was pasted 1 time(s)."
          },
          {
            "source": "measured",
            "signal": "Question 2: the candidate left the page 1 time(s) while answering."
          },
          {
            "source": "measured",
            "signal": "The candidate left the page 2 more time(s) when no question was open."
          },
          {
            "source": "ai",
            "signal": "generic wording"
          }
        ],
        "protections": [
          "Run it live (video call or in the room) and ask follow-up questions on the candidate's own answers.",
          "Ask for their own past work: \"what went wrong in your last project and what did you change?\"",
          "Use hands-on tasks on a shared screen, and ask them to explain each step while they do it.",
          "Use scenario questions with local details that are not on the internet, and change numbers every time.",
          "Set a time limit, and take the typing speed, pasting and leaving the page as signals (this page records them).",
          "Ask for a short spoken explanation of a written answer: a person who wrote it can explain it, a person who pasted it cannot."
        ],
        "disclaimer": "This is an indication, not proof. Fluent people also write fluent answers. Use it to ask follow-up questions in person, not to decide alone."
      }
    },
    "empty": {
      "assessmentDate": "2026-12-04",
      "candidate": {
        "fullName": "Rafi",
        "employeeId": "BS23001",
        "totalExperience": "In training since 2026-10-01"
      },
      "topics": [
        "Git basics",
        "Sprint work"
      ],
      "depth": "INTERMEDIATE",
      "verdict": "NEED_IMPROVEMENT",
      "score": 33,
      "summary": "",
      "transcript": [
        {
          "questionId": 1,
          "type": "MCQ",
          "topic": "Git basics",
          "question": "What does rebase do?",
          "answer": "Replays commits on a new base",
          "options": [
            "Replays commits on a new base",
            "Deletes a branch",
            "Pushes to remote",
            "Squashes the stash"
          ],
          "correctOption": 0,
          "score": 100,
          "comment": "Correct."
        },
        {
          "questionId": 2,
          "type": "THEORY",
          "topic": "Sprint work",
          "question": "The login fix broke sessions. What now?",
          "answer": "Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. ",
          "options": [],
          "correctOption": null,
          "score": 0,
          "comment": "Not graded."
        },
        {
          "questionId": 3,
          "type": "PSEUDOCODE",
          "topic": "Sprint work",
          "question": "Write the steps to retry a failed login call.",
          "answer": "call; if fail call again",
          "options": [],
          "correctOption": null,
          "score": 0,
          "comment": "Not graded."
        }
      ],
      "gaps": [],
      "lessonPlan": [],
      "aiUse": {
        "likelihood": "HIGH",
        "signals": [
          {
            "source": "measured",
            "signal": "Question 2: 615 characters in 20 seconds, faster than typing."
          },
          {
            "source": "measured",
            "signal": "Question 2: text was pasted 1 time(s)."
          },
          {
            "source": "measured",
            "signal": "Question 2: the candidate left the page 1 time(s) while answering."
          },
          {
            "source": "measured",
            "signal": "The candidate left the page 2 more time(s) when no question was open."
          }
        ],
        "protections": [
          "Run it live (video call or in the room) and ask follow-up questions on the candidate's own answers.",
          "Ask for their own past work: \"what went wrong in your last project and what did you change?\"",
          "Use hands-on tasks on a shared screen, and ask them to explain each step while they do it.",
          "Use scenario questions with local details that are not on the internet, and change numbers every time.",
          "Set a time limit, and take the typing speed, pasting and leaving the page as signals (this page records them).",
          "Ask for a short spoken explanation of a written answer: a person who wrote it can explain it, a person who pasted it cannot."
        ],
        "disclaimer": "This is an indication, not proof. Fluent people also write fluent answers. Use it to ask follow-up questions in person, not to decide alone."
      }
    },
    "partial": {
      "assessmentDate": "2026-12-04",
      "candidate": {
        "fullName": "Rafi",
        "employeeId": "BS23001",
        "totalExperience": "In training since 2026-10-01"
      },
      "topics": [
        "Git basics",
        "Sprint work"
      ],
      "depth": "INTERMEDIATE",
      "verdict": "NEED_IMPROVEMENT",
      "score": 33,
      "summary": "",
      "transcript": [
        {
          "questionId": 1,
          "type": "MCQ",
          "topic": "Git basics",
          "question": "What does rebase do?",
          "answer": "Replays commits on a new base",
          "options": [
            "Replays commits on a new base",
            "Deletes a branch",
            "Pushes to remote",
            "Squashes the stash"
          ],
          "correctOption": 0,
          "score": 100,
          "comment": "Correct."
        },
        {
          "questionId": 2,
          "type": "THEORY",
          "topic": "Sprint work",
          "question": "The login fix broke sessions. What now?",
          "answer": "Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. Roll back the change and check sessions. ",
          "options": [],
          "correctOption": null,
          "score": 0,
          "comment": ""
        },
        {
          "questionId": 3,
          "type": "PSEUDOCODE",
          "topic": "Sprint work",
          "question": "Write the steps to retry a failed login call.",
          "answer": "call; if fail call again",
          "options": [],
          "correctOption": null,
          "score": 0,
          "comment": "Not graded."
        }
      ],
      "gaps": [],
      "lessonPlan": [],
      "aiUse": {
        "likelihood": "HIGH",
        "signals": [
          {
            "source": "measured",
            "signal": "Question 2: 615 characters in 20 seconds, faster than typing."
          },
          {
            "source": "measured",
            "signal": "Question 2: text was pasted 1 time(s)."
          },
          {
            "source": "measured",
            "signal": "Question 2: the candidate left the page 1 time(s) while answering."
          },
          {
            "source": "measured",
            "signal": "The candidate left the page 2 more time(s) when no question was open."
          }
        ],
        "protections": [
          "Run it live (video call or in the room) and ask follow-up questions on the candidate's own answers.",
          "Ask for their own past work: \"what went wrong in your last project and what did you change?\"",
          "Use hands-on tasks on a shared screen, and ask them to explain each step while they do it.",
          "Use scenario questions with local details that are not on the internet, and change numbers every time.",
          "Set a time limit, and take the typing speed, pasting and leaving the page as signals (this page records them).",
          "Ask for a short spoken explanation of a written answer: a person who wrote it can explain it, a person who pasted it cannot."
        ],
        "disclaimer": "This is an indication, not proof. Fluent people also write fluent answers. Use it to ask follow-up questions in person, not to decide alone."
      }
    }
  }
} as unknown as {
  setup: AiAssessmentSetup;
  questions: AiAssessmentQuestion[];
  answers: AiAssessmentAnswer[];
  outputs: Record<'full' | 'empty' | 'partial', unknown>;
  reports: Record<'full' | 'empty' | 'partial', AiAssessmentReport>;
};
