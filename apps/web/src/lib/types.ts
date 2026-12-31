// Small value types shared by several features. The API's own shapes live in packages/contracts.

export type Role = "PM" | "TRAINEE";
export type Position = "FRONTEND" | "BACKEND" | "FULLSTACK" | "QA" | "OTHER";
export type AttendanceMode = "PHYSICAL" | "ONLINE";
export type Resource = "TRAINEE" | "CENTRAL_RND" | "INDUSTRIAL_ATTACHMENT" | "SBU";
export type SourceStatus = "connected" | "sample" | "unavailable" | "PM-entered";
