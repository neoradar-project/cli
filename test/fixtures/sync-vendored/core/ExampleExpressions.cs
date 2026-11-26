namespace Example;

internal static class ExampleExpressions
{
    internal const string DeltaKey = "delta";

    private const string Shared =
        "Severity of this net: " +
        "0 none, 3 alert";

    internal static readonly ExpressionVariableInfo[] Variables =
    [
        new("alpha", "Alpha", "Says \"hi\" and a back\\slash", DataType.Aircraft, ExpressionCatalog.GroupPosition, ExpressionValueType.Int, "1"),
        new("beta", "Beta", Shared, DataType.Aircraft, ExpressionCatalog.GroupRoute, ExpressionValueType.Enum, "0", s_values),
        new(DeltaKey, "Delta", "A key held in a const of the same file", DataType.Aircraft, ExpressionCatalog.GroupPosition, ExpressionValueType.String, "d"),
        new("gamma", "Gamma", "A controller row", DataType.Controller, ExpressionCatalog.GroupPosition, ExpressionValueType.String, "x"),
    ];
}
