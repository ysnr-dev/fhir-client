require "timeout"

class AddNoticeRecipientCareTeams < ActiveRecord::Migration[8.0]
  # 通知の宛先になるチーム(放射線部・薬剤部・医事課)を含む、チーム医療の初期値を上流の CareTeam に入れる
  # (CareTeamPresets。本番は seed を流せないので migration で入れる)。種別が同じチームがあれば入れない。
  # 上流に届かないときは起動を止めずに飛ばす。その環境では「マスタメンテ > チーム医療」から登録する。
  disable_ddl_transaction!

  # 上流が起きるのを待つ上限(秒)。起動の中で走るので、応答が無いまま待ち続けない。
  UPSTREAM_WAIT = 180

  def up
    result = Timeout.timeout(UPSTREAM_WAIT) { CareTeamPresets.load! }
    say "CareTeam: created #{result.created}, kept #{result.kept}", true
    say "CareTeam: 残りは登録していません(#{result.error})。マスタメンテ > チーム医療 から登録してください", true if result.error
  rescue Timeout::Error
    say "CareTeam: 上流が応答しないため登録していません。マスタメンテ > チーム医療 から登録してください", true
  end

  def down
    # メンバーを登録したチームを消さない。
  end
end
