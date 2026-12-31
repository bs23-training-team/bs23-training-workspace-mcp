import { BadRequestException, ValidationPipe } from '@nestjs/common';

import { CreateTraineeDto } from '../../../../src/modules/identity/dto/create-trainee.dto.js';

// The same pipe as the route (identity.controller.ts): unknown fields are stripped, strings are trimmed by the DTO.
const pipe = new ValidationPipe({ whitelist: true, transform: true, expectedType: CreateTraineeDto });
const read = (body: Record<string, unknown>) => pipe.transform(body, { type: 'body', metatype: CreateTraineeDto }) as Promise<CreateTraineeDto>;

const base = {
    userId: 'BS2302',
    name: 'New User',
    email: 'new.user@example.com',
    temporaryPassword: 'Temp0rary!pw1',
    position: 'BACKEND',
    attendanceMode: 'ONLINE',
    onboardDate: '2026-02-01',
    departureDate: '2027-02-01',
};

describe('CreateTraineeDto: the departure date', () => {
    it('is required for every resource except CENTRAL_RND, and for a body with no resource (TRAINEE)', async () => {
        for (const resource of [undefined, 'TRAINEE', 'INDUSTRIAL_ATTACHMENT', 'SBU']) {
            for (const departureDate of [undefined, null]) {
                await expect(read({ ...base, resource, departureDate })).rejects.toBeInstanceOf(BadRequestException);
            }
            // An empty text passes the shape check, as it always did; the service refuses it ("Departure date is required").
            await expect(read({ ...base, resource })).resolves.toMatchObject({ departureDate: '2027-02-01' });
        }
    });

    it('may be left out, null or empty for a CENTRAL_RND user', async () => {
        for (const departureDate of [undefined, null, '']) {
            await expect(read({ ...base, resource: 'CENTRAL_RND', departureDate })).resolves.toMatchObject({ resource: 'CENTRAL_RND' });
        }
    });

    it('is still validated when a CENTRAL_RND user sends one: it must be text of at most 10 characters', async () => {
        await expect(read({ ...base, resource: 'CENTRAL_RND', departureDate: 20270201 })).rejects.toBeInstanceOf(BadRequestException);
        await expect(read({ ...base, resource: 'CENTRAL_RND', departureDate: '2027-02-01T00:00' })).rejects.toBeInstanceOf(BadRequestException);
        await expect(read({ ...base, resource: 'CENTRAL_RND', departureDate: '2027-02-01' })).resolves.toMatchObject({ departureDate: '2027-02-01' });
    });
});

describe('CreateTraineeDto: the Central R&D details', () => {
    it('are all optional', async () => {
        const dto = await read({ ...base });
        for (const key of ['expertise', 'billType', 'nonBilledSince', 'sbu', 'plannedStatus', 'experience', 'notes']) {
            expect((dto as unknown as Record<string, unknown>)[key]).toBeUndefined();
        }
    });

    it('are kept (trimmed) when sent, and null is allowed', async () => {
        const dto = await read({ ...base, resource: 'CENTRAL_RND', expertise: ' Node.js ', billType: null, nonBilledSince: ' 2026-12-01 ', sbu: 'SBU 1', plannedStatus: ' Next project ', experience: '3y', notes: ' hi ' });
        expect(dto).toMatchObject({ expertise: 'Node.js', billType: null, nonBilledSince: '2026-12-01', sbu: 'SBU 1', plannedStatus: 'Next project', experience: '3y', notes: 'hi' });
    });

    it('must be text, within the limits of the contracts', async () => {
        const over = { expertise: 201, billType: 101, sbu: 101, plannedStatus: 101, experience: 101, notes: 2001 } as const;
        for (const [field, length] of Object.entries(over)) {
            await expect(read({ ...base, [field]: 'x'.repeat(length) })).rejects.toBeInstanceOf(BadRequestException);
            await expect(read({ ...base, [field]: 'x'.repeat(length - 1) })).resolves.toBeDefined();
            await expect(read({ ...base, [field]: 12 })).rejects.toBeInstanceOf(BadRequestException);
        }
        await expect(read({ ...base, nonBilledSince: '2026-12-01T00:00:00Z' })).rejects.toBeInstanceOf(BadRequestException);
    });

    it('drop the old duration text and a Duration (Days) sent by the caller: the number is calculated', async () => {
        const dto = await read({ ...base, resource: 'CENTRAL_RND', duration: '6 months', durationDays: 40 });
        expect(dto).not.toHaveProperty('duration');
        expect(dto).not.toHaveProperty('durationDays');
    });

    it('do not let a caller choose the workspace, the managing PM or the role', async () => {
        const dto = await read({ ...base, workspaceId: 'other', pmId: 'PM9', role: 'PM' });
        for (const key of ['workspaceId', 'pmId', 'role']) expect(dto).not.toHaveProperty(key);
    });
});
