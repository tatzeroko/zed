public with sharing class Greeter {
    @AuraEnabled
    public static String greet(String name) {
        return 'Hello ' + name;
    }

    public static String caller() {
        return greet('Zed');
    }
}
