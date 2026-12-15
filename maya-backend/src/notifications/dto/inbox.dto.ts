import { IsUUID } from 'class-validator';

/** :id of an inbox item. */
export class InboxIdParam {
  @IsUUID()
  id!: string;
}
