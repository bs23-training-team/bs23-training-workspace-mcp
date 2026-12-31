import { ROLES_KEY } from '../../../../src/modules/identity/decorators/access.decorators.js';
import { PmUserSprintController } from '../../../../src/modules/sprint/pm-user-sprint.controller.js';

const PM = { role: 'PM' as const, pmId: 'PM001', workspaceId: 'w1' };

describe('PmUserSprintController', () => {
  const sprint = { getSummary: vi.fn(), getBoard: vi.fn() };
  const controller = new PmUserSprintController(sprint as never);

  beforeEach(() => vi.clearAllMocks());

  it('is limited to PMs', () => {
    expect(Reflect.getMetadata(ROLES_KEY, PmUserSprintController)).toEqual(['PM']);
  });

  it('takes the PM from the guard and the user id from the URL', () => {
    void controller.getSummary(PM, 'BS23001');
    void controller.getBoard(PM, 'BS23001', { date: '2026-11-20' });
    expect(sprint.getSummary).toHaveBeenCalledWith(PM, 'BS23001');
    expect(sprint.getBoard).toHaveBeenCalledWith(PM, 'BS23001', '2026-11-20');
  });
});
