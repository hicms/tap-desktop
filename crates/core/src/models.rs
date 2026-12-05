pub struct Model {
    pub id: &'static str,
    pub name: &'static str,
    pub description: &'static str,
    pub hint: &'static str,
}

pub const MODELS: &[Model] = &[
    Model { id: "hy-mt3", name: "标准翻译", description: "混元翻译 Hy-MT3，均衡准确，适合日常翻译", hint: "" },
    Model {
        id: "hy-mt3-literal",
        name: "直译模式",
        description: "忠实原文措辞与句式，适合合同、技术文档",
        hint: "翻译要求：直译，忠实于原文的措辞与句式，不意译、不增删内容。",
    },
    Model {
        id: "hy-mt3-fluent",
        name: "流畅模式",
        description: "译文自然流畅，可适度意译，适合文章与对话",
        hint: "翻译要求：译文流畅自然，符合目标语言的表达习惯，可适度意译。",
    },
];

pub const DEFAULT_MODEL: &str = "hy-mt3";

pub fn get_model(id: &str) -> Option<&'static Model> {
    MODELS.iter().find(|m| m.id == id)
}
