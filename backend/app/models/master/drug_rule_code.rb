module Master
  # 薬剤チェックの規則(相互作用・用量・病名)が薬を指すコード。成分・ATC 分類・YJ コードの先頭 4〜7 桁
  # (DrugInteraction::CODE_FORMAT)に加えて、薬剤群(`G:` + 群のコード)で書ける。docs/drug-group-design.md §4.3
  module DrugRuleCode
    GROUP_PREFIX = "G:".freeze
    GROUP_FORMAT = /\AG:(?<group>[a-z0-9]+(?:-[a-z0-9]+)*)\z/
    FORMAT = Regexp.union(DrugInteraction::CODE_FORMAT, GROUP_FORMAT)
    FORMAT_MESSAGE = "は YJ コードの先頭 4〜7 桁・成分の ID・ATC 分類・薬剤群のいずれかで入力してください".freeze

    class << self
      # 成分の I・ATC 分類の英字は大文字、群のコードは英小文字にそろえる。
      def normalize(code)
        text = code.to_s.strip
        text.match?(/\Ag:/i) ? "#{GROUP_PREFIX}#{text[GROUP_PREFIX.length..].downcase}" : text.upcase
      end

      # 群を指すコードなら群のコード、そうでなければ nil。
      def group_code(code)
        code.to_s[GROUP_FORMAT, :group]
      end

      # 群のコードを、規則に書くコードにする。
      def for_group(group_code)
        "#{GROUP_PREFIX}#{group_code}"
      end

      # 書式と、指している群がマスタにあることを確かめる。
      def validate(record, *attributes)
        attributes.each do |attribute|
          code = record[attribute]
          next if code.blank?

          if !code.match?(FORMAT)
            record.errors.add(attribute, FORMAT_MESSAGE)
          elsif (group = group_code(code)) && !Master::DrugGroup.exists?(code: group)
            record.errors.add(attribute, "の薬剤群 #{group} はありません")
          end
        end
      end
    end
  end
end
