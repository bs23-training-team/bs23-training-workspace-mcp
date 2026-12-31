import { PmUserSprintService } from '../../../../src/modules/sprint/pm-user-sprint.service.js';

const PM = { role: 'PM' as const, pmId: 'PM001', workspaceId: 'w1' };
const AS_USER = { role: 'USER', userId: 'BS23001', workspaceId: 'w1' };

describe('PmUserSprintService', () => {
  const repository = { findUser: vi.fn() };
  const sprint = { getSummary: vi.fn(), getBoard: vi.fn() };
  const service = new PmUserSprintService(repository as never, sprint as never);

  beforeEach(() => {
    vi.clearAllMocks();
    repository.findUser.mockResolvedValue({ userId: 'BS23001', name: 'Ann' });
    sprint.getSummary.mockResolvedValue({ days: [] });
    sprint.getBoard.mockResolvedValue({ tasks: [] });
  });

  it('reads any user of the workspace, whoever manages the user (no pmId in the lookup)', async () => {
    await service.getSummary(PM, 'BS23001');
    expect(repository.findUser).toHaveBeenCalledWith('w1', 'BS23001');
  });

  it('answers what the user would see, asked as that user', async () => {
    await expect(service.getSummary(PM, 'BS23001')).resolves.toEqual({ days: [] });
    expect(sprint.getSummary).toHaveBeenCalledWith(AS_USER);
    await service.getBoard(PM, 'BS23001', '2026-11-20');
    expect(sprint.getBoard).toHaveBeenCalledWith(AS_USER, '2026-11-20');
  });

  it('is "not found" for a user of another workspace or an unknown user', async () => {
    repository.findUser.mockResolvedValue(null);
    await expect(service.getSummary(PM, 'NOPE')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(service.getBoard(PM, 'NOPE')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(sprint.getSummary).not.toHaveBeenCalled();
  });
});
