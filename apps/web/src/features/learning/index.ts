// Public surface of the learning feature: what pages and other features may import.
//
// The mock helpers are still exported because the PM read-only preview (E04's catalog screens) and
// the dashboard selectors read the mock store. The learner's own screens use the API client.
export * from "./mock-api";
export { BackLink, CourseView, LessonView, TopicView } from "./components/learning";
export {
  LearnerCourseRoadmap,
  LearnerCourseView,
  LearnerLessonView,
  LearnerNotAssigned,
  LearnerRoadmapEmpty,
  LearnerTopicView,
} from "./components/learner-roadmap";
export {
  LearnerLessonActions,
  LearnerLessonDone,
  LearnerTopicActions,
  LearnerTopicQuizEntry,
} from "./components/learner-lesson-actions";
export { completeLesson, errorText, getCourse, getLesson, getRoadmap, getTopic, setTopicState } from "./api";
export {
  LearnerAssignmentBackLink,
  LearnerAssignmentList,
  LearnerAssignmentProgress,
  LearnerAssignmentView,
} from "./components/learner-assignments";
export { LearnerTopicQuiz } from "./components/learner-quiz";
export {
  AssignmentIcon,
  PmAssignmentList,
  PmQuizGenerator,
  QuizIcon,
} from "./components/pm-assignments";
export {
  approveAssignment,
  createAssignment,
  errorText as assignmentErrorText,
  evaluateSubmission,
  generateAssignment,
  generateQuiz,
  getAssignment,
  getAssignmentProgress,
  getAssignments,
  getMyAssignment,
  getMyAssignments,
  getTopicQuiz,
  gradeSubmission,
  publishAssignment,
  rejectAssignment,
  requestAssignmentRevision,
  startQuizAttempt,
  submitAssignment,
  submitQuizAttempt,
} from "./assignment-api";
export {
  useAssignmentProgress,
  useCourse,
  useLesson,
  useMyAssignment,
  useMyAssignments,
  usePmAssignments,
  useRoadmap,
  useTopic,
  useTopicQuiz,
} from "./hooks";
