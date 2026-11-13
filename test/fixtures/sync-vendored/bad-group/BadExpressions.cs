namespace Example;

internal static class BadExpressions
{
    internal static readonly ExpressionVariableInfo[] Variables =
    [
        new("delta", "Delta", "Names a group no file declares", DataType.Aircraft, ExpressionCatalog.GroupMissing, ExpressionValueType.Int, "1"),
    ];
}
