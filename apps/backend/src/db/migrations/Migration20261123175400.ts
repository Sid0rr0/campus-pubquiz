import { Migration } from '@mikro-orm/migrations';

export class Migration20261123175400 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`alter table "rounds" add column "not_doubled" boolean not null default false;`);
  }

  override async down(): Promise<void> {
    this.addSql(`alter table "rounds" drop column "not_doubled";`);
  }

}
