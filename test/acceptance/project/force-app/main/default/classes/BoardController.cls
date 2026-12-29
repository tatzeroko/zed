public with sharing class BoardController {
    @AuraEnabled(cacheable=true)
    public static String title(String id) {
        return id;
    }
}
