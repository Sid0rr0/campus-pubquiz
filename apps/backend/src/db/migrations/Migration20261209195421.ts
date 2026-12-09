import { Migration } from '@mikro-orm/migrations';

export class Migration20261209195421 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`alter table "game_sessions" add column "question_opened_at" jsonb not null default '{}';`);

    this.addSql(`alter table "rounds" add column "speed_round" boolean not null default false;`);

    this.addSql(`alter table "answers" add column "speed_bonus" boolean null;`);
  }

  override async down(): Promise<void> {
    this.addSql(`alter table "game_sessions" drop column "question_opened_at";`);

    this.addSql(`alter table "rounds" drop column "speed_round";`);

    this.addSql(`alter table "answers" drop column "speed_bonus";`);
  }

}
