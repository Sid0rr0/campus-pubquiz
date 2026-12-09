import { Migration } from '@mikro-orm/migrations';

export class Migration20261209211903 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`alter table "game_sessions" add column "speed_round_ids" jsonb not null default '[]';`);

    // Sessions already on a quiz start from its Speed rounds as they stand now.
    this.addSql(`update "game_sessions" gs set "speed_round_ids" = coalesce((select jsonb_agg(r.id order by r.order_index) from "rounds" r where r.quiz_id = gs.quiz_id and r.speed_round), '[]'::jsonb);`);
  }

  override async down(): Promise<void> {
    this.addSql(`alter table "game_sessions" drop column "speed_round_ids";`);
  }

}
