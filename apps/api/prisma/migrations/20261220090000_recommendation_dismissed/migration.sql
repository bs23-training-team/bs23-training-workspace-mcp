-- A PM can dismiss a suggested course: its suggestions are kept (the trainee still sees them) but leave the board.
ALTER TYPE "RecommendationStatus" ADD VALUE 'DISMISSED';
